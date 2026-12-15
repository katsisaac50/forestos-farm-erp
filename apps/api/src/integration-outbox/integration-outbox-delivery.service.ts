import {
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import { Model } from 'mongoose';

import {
  IntegrationOutboxDocument,
  IntegrationOutboxEvent,
} from './integration-outbox.schema';

export type OutboxEventContract = {
  eventType: string;
  schemaVersion: number;
};

export type OutboxDeliveryOptions = {
  leaseMs?: number;
  maxAttempts?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  supportedContracts?: readonly OutboxEventContract[];
};

export type IntegrationOutboxDeliveryClaim = {
  _id: unknown;
  organizationId: string;
  eventId: string;
  eventType: string;
  schemaVersion: number;
  attemptCount: number;
  lockedBy: string;
  lockToken: string;
};

export type OutboxFailureResult =
  | 'retry_scheduled'
  | 'dead_letter'
  | 'lease_lost';

const DEFAULTS = {
  leaseMs: 60_000,
  maxAttempts: 5,
  retryBaseMs: 1_000,
  retryMaxMs: 15 * 60_000,
};

function requiredText(value: unknown, field: string, max = 160): string {
  const result = String(value ?? '').trim();

  if (!result || result.length > max) {
    throw new BadRequestException(
      `${field} is required and must not exceed ${max} characters`,
    );
  }

  return result;
}

function boundedInteger(
  value: number,
  field: string,
  minimum: number,
  maximum: number,
): number {
  if (
    !Number.isInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    throw new BadRequestException(
      `${field} must be an integer between ${minimum} and ${maximum}`,
    );
  }

  return value;
}

function safeErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : String(error ?? 'Delivery failed');

  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return (cleaned || 'Delivery failed').slice(0, 2000);
}

@Injectable()
export class IntegrationOutboxDeliveryService {
  constructor(
    @InjectModel(IntegrationOutboxEvent.name)
    private readonly events: Model<IntegrationOutboxDocument>,
  ) {}

  /**
   * Atomically claims one eligible event.
   *
   * Delivery is at-least-once. A worker crash after a handler succeeds
   * but before acknowledgement can result in a later redelivery.
   */
  async claimNext(
    rawWorkerId: string,
    options: OutboxDeliveryOptions = {},
  ): Promise<any | null> {
    const workerId = requiredText(rawWorkerId, 'workerId');
    const leaseMs = boundedInteger(
      options.leaseMs ?? DEFAULTS.leaseMs,
      'leaseMs',
      1_000,
      60 * 60_000,
    );

    const now = new Date();
    const lockToken = randomUUID();
    const lockUntil = new Date(now.getTime() + leaseMs);

    const eligibility: Record<string, unknown> = {
      $or: [
        {
          status: { $in: ['pending', 'failed'] },
          availableAt: { $lte: now },
        },
        {
          status: 'processing',
          $or: [
            { lockUntil: { $lte: now } },
            { lockUntil: { $exists: false } },
            { lockUntil: null },
          ],
        },
      ],
    };

    if (options.supportedContracts !== undefined) {
      const contracts = options.supportedContracts;

      if (!Array.isArray(contracts) || contracts.length === 0) {
        throw new BadRequestException(
          'supportedContracts must contain at least one event contract',
        );
      }

      const normalizedContracts = contracts.map((contract) => {
        const eventType = requiredText(
          contract?.eventType,
          'supportedContracts.eventType',
        );

        const schemaVersion = contract?.schemaVersion;

        if (
          !Number.isInteger(schemaVersion) ||
          schemaVersion < 1
        ) {
          throw new BadRequestException(
            'supportedContracts.schemaVersion must be a positive integer',
          );
        }

        return { eventType, schemaVersion };
      });

      const uniqueContracts = new Map(
        normalizedContracts.map((contract) => [
          `${contract.eventType}:${contract.schemaVersion}`,
          contract,
        ]),
      );

      eligibility.$and = [
        { $or: eligibility.$or },
        { $or: Array.from(uniqueContracts.values()) },
      ];

      delete eligibility.$or;
    }

    return this.events
      .findOneAndUpdate(
        eligibility,
        {
          $set: {
            status: 'processing',
            lockedBy: workerId,
            lockToken,
            lockUntil,
          },
          $inc: { attemptCount: 1 },
        },
        {
          new: true,
          sort: { availableAt: 1, createdAt: 1, _id: 1 },
        },
      )
      .lean();
  }

  /**
   * Acknowledges delivery only while the caller still owns an
   * unexpired claim. Returns false if the lease has been lost.
   */
  async acknowledge(
    claim: IntegrationOutboxDeliveryClaim,
    deliveredAt: Date = new Date(),
  ): Promise<boolean> {
    this.validateClaim(claim);

    if (
      !(deliveredAt instanceof Date) ||
      !Number.isFinite(deliveredAt.getTime())
    ) {
      throw new BadRequestException('deliveredAt must be a valid Date');
    }

    const now = new Date();

    if (deliveredAt.getTime() > now.getTime()) {
      throw new BadRequestException('deliveredAt cannot be in the future');
    }

    const updated = await this.events.findOneAndUpdate(
      {
        _id: claim._id,
        organizationId: claim.organizationId,
        status: 'processing',
        lockedBy: claim.lockedBy,
        lockToken: claim.lockToken,
        lockUntil: { $gt: now },
      },
      {
        $set: {
          status: 'delivered',
          deliveredAt,
        },
        $unset: {
          lockedBy: 1,
          lockToken: 1,
          lockUntil: 1,
        },
      },
      { new: true },
    ).lean();

    return Boolean(updated);
  }

  /**
   * Releases a failed claim for retry or moves it to dead-letter.
   * A stale worker cannot change an event after losing its lease.
   */
  async recordFailure(
    claim: IntegrationOutboxDeliveryClaim,
    error: unknown,
    options: OutboxDeliveryOptions = {},
    failedAt: Date = new Date(),
  ): Promise<OutboxFailureResult> {
    this.validateClaim(claim);

    if (
      !(failedAt instanceof Date) ||
      !Number.isFinite(failedAt.getTime())
    ) {
      throw new BadRequestException('failedAt must be a valid Date');
    }

    const maxAttempts = boundedInteger(
      options.maxAttempts ?? DEFAULTS.maxAttempts,
      'maxAttempts',
      1,
      100,
    );

    const retryBaseMs = boundedInteger(
      options.retryBaseMs ?? DEFAULTS.retryBaseMs,
      'retryBaseMs',
      100,
      24 * 60 * 60_000,
    );

    const retryMaxMs = boundedInteger(
      options.retryMaxMs ?? DEFAULTS.retryMaxMs,
      'retryMaxMs',
      retryBaseMs,
      7 * 24 * 60 * 60_000,
    );

    const deadLetter = claim.attemptCount >= maxAttempts;
    const exponent = Math.min(claim.attemptCount - 1, 30);
    const delay = Math.min(
      retryMaxMs,
      retryBaseMs * Math.pow(2, exponent),
    );

    const setFields: Record<string, unknown> = {
      status: deadLetter ? 'dead_letter' : 'failed',
      lastError: safeErrorMessage(error),
    };

    if (!deadLetter) {
      setFields.availableAt = new Date(failedAt.getTime() + delay);
    }

    const ownershipCheckAt = new Date();

    const updated = await this.events.findOneAndUpdate(
      {
        _id: claim._id,
        organizationId: claim.organizationId,
        status: 'processing',
        lockedBy: claim.lockedBy,
        lockToken: claim.lockToken,
        lockUntil: { $gt: ownershipCheckAt },
      },
      {
        $set: setFields,
        $unset: {
          lockedBy: 1,
          lockToken: 1,
          lockUntil: 1,
        },
      },
      { new: true },
    ).lean();

    if (!updated) {
      return 'lease_lost';
    }

    return deadLetter ? 'dead_letter' : 'retry_scheduled';
  }

  /**
   * Extends an active claim only while the caller still owns its
   * unexpired lease. An expired or superseded claim cannot be revived.
   */
  async renewLease(
    claim: IntegrationOutboxDeliveryClaim,
    leaseMs: number = DEFAULTS.leaseMs,
  ): Promise<boolean> {
    this.validateClaim(claim);

    const duration = boundedInteger(
      leaseMs,
      'leaseMs',
      1_000,
      60 * 60_000,
    );

    const now = new Date();
    const lockUntil = new Date(now.getTime() + duration);

    const updated = await this.events.findOneAndUpdate(
      {
        _id: claim._id,
        organizationId: claim.organizationId,
        status: 'processing',
        lockedBy: claim.lockedBy,
        lockToken: claim.lockToken,
        lockUntil: { $gt: now },
      },
      {
        $set: { lockUntil },
      },
      { new: true },
    ).lean();

    return Boolean(updated);
  }
  private validateClaim(
    claim: IntegrationOutboxDeliveryClaim,
  ): void {
    if (!claim || typeof claim !== 'object') {
      throw new BadRequestException('A delivery claim is required');
    }

    if (
      claim._id === undefined ||
      claim._id === null ||
      !Number.isInteger(claim.attemptCount) ||
      claim.attemptCount < 1
    ) {
      throw new BadRequestException('The delivery claim is invalid');
    }

    requiredText(claim.organizationId, 'claim.organizationId', 128);
    requiredText(claim.eventId, 'claim.eventId');
    requiredText(claim.eventType, 'claim.eventType');
    if (!Number.isInteger(claim.schemaVersion) || claim.schemaVersion < 1) {
      throw new BadRequestException('claim.schemaVersion must be a positive integer');
    }
    requiredText(claim.lockedBy, 'claim.lockedBy');
    requiredText(claim.lockToken, 'claim.lockToken', 200);
  }
}

import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';

import {
  IntegrationOutboxDocument,
  IntegrationOutboxEvent,
} from './integration-outbox.schema';

import {
  OrganizationContext,
  requireOrganizationContext,
} from '../organizations/organization-context';

export type EnqueueIntegrationEventInput = {
  eventId: string;
  eventType: string;
  schemaVersion: number;
  aggregateType: string;
  aggregateId: string;
  sourceModule: string;
  sourceRecordId?: string;
  correlationId: string;
  causationId?: string;
  payload: Record<string, unknown>;
  occurredAt?: Date;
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

/**
 * Stable JSON representation used to compare idempotent event retries.
 * Object keys are sorted recursively; array order is preserved.
 */
function stableJson(value: unknown): string {
  const ancestors = new WeakSet<object>();

  const normalize = (current: unknown, path: string): unknown => {
    if (
      current === null ||
      typeof current === 'string' ||
      typeof current === 'boolean'
    ) {
      return current;
    }

    if (typeof current === 'number') {
      if (!Number.isFinite(current)) {
        throw new BadRequestException(
          `Event payload contains a non-finite number at ${path}`,
        );
      }
      return current;
    }

    if (typeof current !== 'object') {
      throw new BadRequestException(
        `Event payload contains an unsupported value at ${path}`,
      );
    }

    if (ancestors.has(current)) {
      throw new BadRequestException(
        `Event payload contains a circular reference at ${path}`,
      );
    }

    ancestors.add(current);

    try {
      if (Array.isArray(current)) {
        const ownKeys = Reflect.ownKeys(current);

        for (const key of ownKeys) {
          if (typeof key === 'symbol') {
            throw new BadRequestException(
              `Event payload contains a symbol key at ${path}`,
            );
          }

          if (key === 'length') {
            continue;
          }

          if (
            !/^(0|[1-9]\d*)$/.test(key) ||
            Number(key) >= current.length
          ) {
            throw new BadRequestException(
              `Event payload contains an unsupported array property at ${path}`,
            );
          }
        }

        const result: unknown[] = [];

        for (let index = 0; index < current.length; index += 1) {
          if (!Object.prototype.hasOwnProperty.call(current, index)) {
            throw new BadRequestException(
              `Event payload contains a sparse array at ${path}[${index}]`,
            );
          }

          result.push(normalize(current[index], `${path}[${index}]`));
        }

        return result;
      }

      const prototype = Object.getPrototypeOf(current);

      if (prototype !== Object.prototype && prototype !== null) {
        throw new BadRequestException(
          `Event payload contains an unsupported object type at ${path}`,
        );
      }

      const ownKeys = Reflect.ownKeys(current);

      if (ownKeys.some((key) => typeof key === 'symbol')) {
        throw new BadRequestException(
          `Event payload contains a symbol key at ${path}`,
        );
      }

      const record = current as Record<string, unknown>;
      const result: Record<string, unknown> = {};

      for (const key of (ownKeys as string[]).sort()) {
        const descriptor = Object.getOwnPropertyDescriptor(current, key);

        if (
          !descriptor ||
          !descriptor.enumerable ||
          !Object.prototype.hasOwnProperty.call(descriptor, 'value')
        ) {
          throw new BadRequestException(
            `Event payload contains an unsupported property at ${path}.${key}`,
          );
        }

        result[key] = normalize(record[key], `${path}.${key}`);
      }

      return result;
    } finally {
      ancestors.delete(current);
    }
  };

  return JSON.stringify(normalize(value, '$'));
}
@Injectable()
export class IntegrationOutboxService {
  constructor(
    @InjectModel(IntegrationOutboxEvent.name)
    private readonly events: Model<IntegrationOutboxDocument>,
  ) {}

  /**
   * Enqueue an event inside the caller's active transaction.
   *
   * The caller owns the session. This service never starts, commits,
   * aborts or ends a transaction.
   */
  async enqueue(
    rawContext: OrganizationContext,
    input: EnqueueIntegrationEventInput,
    session: ClientSession,
  ): Promise<any> {
    const context = requireOrganizationContext(rawContext);

    if (!session || typeof session.inTransaction !== 'function' ||
        !session.inTransaction()) {
      throw new BadRequestException(
        'Integration events must be enqueued inside an active UnitOfWork transaction',
      );
    }

    if (!input || typeof input !== 'object') {
      throw new BadRequestException('An event envelope is required');
    }

    const now = new Date();
    const occurredAt = input.occurredAt ?? now;

    if (
      !(occurredAt instanceof Date) ||
      !Number.isFinite(occurredAt.getTime())
    ) {
      throw new BadRequestException(
        'occurredAt must be a valid Date when provided',
      );
    }

    const event = {
      organizationId: context.organizationId,
      eventId: requiredText(input.eventId, 'eventId'),
      eventType: requiredText(input.eventType, 'eventType'),
      schemaVersion: Number(input.schemaVersion),
      aggregateType: requiredText(input.aggregateType, 'aggregateType', 100),
      aggregateId: requiredText(input.aggregateId, 'aggregateId'),
      sourceModule: requiredText(input.sourceModule, 'sourceModule', 100),
      sourceRecordId: input.sourceRecordId
        ? requiredText(input.sourceRecordId, 'sourceRecordId')
        : undefined,
      correlationId: requiredText(input.correlationId, 'correlationId'),
      causationId: input.causationId
        ? requiredText(input.causationId, 'causationId')
        : undefined,
      payload: input.payload,
      status: 'pending' as const,
      attemptCount: 0,
      availableAt: now,
      createdBy: context.userId,
      occurredAt,
    };

    if (
      !Number.isInteger(event.schemaVersion) ||
      event.schemaVersion < 1 ||
      event.schemaVersion > 1000000
    ) {
      throw new BadRequestException('schemaVersion must be a positive integer');
    }

    if (
      !event.payload ||
      typeof event.payload !== 'object' ||
      Array.isArray(event.payload)
    ) {
      throw new BadRequestException('Event payload must be a JSON object');
    }

    // Reject circular or non-JSON payloads before persistence.
    const requestedFingerprint = stableJson({
      eventType: event.eventType,
      schemaVersion: event.schemaVersion,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      sourceModule: event.sourceModule,
      sourceRecordId: event.sourceRecordId ?? null,
      correlationId: event.correlationId,
      causationId: event.causationId ?? null,
      payload: event.payload,
    });

    const existing = await this.findByIdentity(
      context.organizationId,
      event.eventId,
      session,
    );

    if (existing) {
      this.assertSameEvent(existing, requestedFingerprint);
      return existing;
    }

    const [created] = await this.events.create([event], { session });
    return created.toObject();
  }

  private async findByIdentity(
    organizationId: string,
    eventId: string,
    session: ClientSession,
  ): Promise<any> {
    return this.events
      .findOne({ organizationId, eventId })
      .session(session)
      .lean();
  }

  private assertSameEvent(existing: any, requestedFingerprint: string): void {
    const existingFingerprint = stableJson({
      eventType: existing.eventType,
      schemaVersion: existing.schemaVersion,
      aggregateType: existing.aggregateType,
      aggregateId: existing.aggregateId,
      sourceModule: existing.sourceModule,
      sourceRecordId: existing.sourceRecordId ?? null,
      correlationId: existing.correlationId,
      causationId: existing.causationId ?? null,
      payload: existing.payload,
    });

    if (existingFingerprint !== requestedFingerprint) {
      throw new ConflictException(
        'The eventId already exists with different event content',
      );
    }
  }
}

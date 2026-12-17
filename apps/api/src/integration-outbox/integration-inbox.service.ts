import {
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';

import {
  IntegrationInboxRecord,
} from './integration-inbox.schema';
import {
  IntegrationOutboxEnvelope,
} from './integration-outbox-handler.registry';

export type IntegrationInboxExecutionResult =
  | { status: 'processed' }
  | { status: 'already_processed' };

function requiredText(
  value: unknown,
  field: string,
  maximum: number,
): string {
  if (typeof value !== 'string') {
    throw new BadRequestException(`${field} must be a string.`);
  }

  const normalized = value.trim();

  if (!normalized || normalized.length > maximum) {
    throw new BadRequestException(`${field} is invalid.`);
  }

  return normalized;
}

@Injectable()
export class IntegrationInboxService {
  constructor(
    @InjectModel(IntegrationInboxRecord.name)
    private readonly inboxModel: Model<IntegrationInboxRecord>,
  ) {}

  /**
   * Executes a consumer once for a tenant/event/consumer identity.
   *
   * The caller must provide an active transaction session.
   * The inbox insert and handler writes share that same session.
   *
   * Duplicate-key races are intentionally allowed to propagate.
   * The failed transaction must be retried; a subsequent delivery
   * will observe the committed inbox record and safely skip the handler.
   */
  async executeOnce<TPayload extends Record<string, unknown>>(
    event: IntegrationOutboxEnvelope<TPayload>,
    consumerName: string,
    session: ClientSession,
    handler: (session: ClientSession) => Promise<void>,
  ): Promise<IntegrationInboxExecutionResult> {
    if (
      !session ||
      typeof session.withTransaction !== 'function' ||
      typeof session.inTransaction !== 'function' ||
      !session.inTransaction()
    ) {
      throw new BadRequestException(
        'An active MongoDB transaction session is required.',
      );
    }

    if (typeof handler !== 'function') {
      throw new BadRequestException('A consumer handler is required.');
    }

    const organizationId = requiredText(
      event?.organizationId,
      'organizationId',
      128,
    );
    const eventId = requiredText(event?.eventId, 'eventId', 160);
    const normalizedConsumer = requiredText(
      consumerName,
      'consumerName',
      120,
    );
    const eventType = requiredText(event?.eventType, 'eventType', 160);
    const sourceModule = requiredText(
      event?.sourceModule,
      'sourceModule',
      100,
    );

    if (
      !Number.isInteger(event?.schemaVersion) ||
      event.schemaVersion < 1 ||
      event.schemaVersion > 1_000_000
    ) {
      throw new BadRequestException('schemaVersion is invalid.');
    }

    const existing = await this.inboxModel
      .findOne({
        organizationId,
        eventId,
        consumerName: normalizedConsumer,
      })
      .session(session)
      .lean()
      .exec();

    if (existing) {
      return { status: 'already_processed' };
    }

    await this.inboxModel.create(
      [{
        organizationId,
        eventId,
        consumerName: normalizedConsumer,
        eventType,
        schemaVersion: event.schemaVersion,
        sourceModule,
        processedAt: new Date(),
      }],
      { session },
    );

    // Any failure must abort the same transaction, including the inbox insert.
    await handler(session);

    return { status: 'processed' };
  }
}

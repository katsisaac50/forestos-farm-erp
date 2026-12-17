import { BadRequestException, Injectable } from '@nestjs/common';
import type { OutboxEventContract } from './integration-outbox-delivery.service';
import type { ClientSession } from 'mongoose';

export type IntegrationOutboxEnvelope<
  TPayload extends Record<string, unknown> = Record<string, unknown>,
> = {
  organizationId: string;
  eventId: string;
  eventType: string;
  schemaVersion: number;
  aggregateType: string;
  aggregateId: string;
  sourceModule: string;
  sourceRecordId?: string;
  correlationId: string;
  causationId?: string;
  payload: TPayload;
  occurredAt: Date;
  createdAt: Date;
};

export interface IntegrationOutboxHandler<
  TPayload extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly consumerName: string;
  readonly eventType: string;
  readonly schemaVersion: number;

  handle(
    event: IntegrationOutboxEnvelope<TPayload>,
    session: ClientSession,
  ): Promise<void>;
}

function normalizeConsumerName(value: unknown): string {
  if (typeof value !== 'string') {
    throw new BadRequestException(
      'Outbox handler consumerName must be a string.',
    );
  }

  const normalized = value.trim();

  if (!normalized || normalized.length > 120) {
    throw new BadRequestException(
      'Outbox handler consumerName is invalid.',
    );
  }

  return normalized;
}

type RegisteredHandler = {
  contract: OutboxEventContract;
  handler: IntegrationOutboxHandler;
};

function normalizeEventType(value: unknown): string {
  if (typeof value !== 'string') {
    throw new BadRequestException('Outbox handler eventType must be a string.');
  }

  const normalized = value.trim();

  if (!normalized || normalized.length > 160) {
    throw new BadRequestException('Outbox handler eventType is invalid.');
  }

  return normalized;
}

function normalizeSchemaVersion(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > 1_000_000
  ) {
    throw new BadRequestException('Outbox handler schemaVersion is invalid.');
  }

  return value;
}

function contractKey(eventType: string, schemaVersion: number): string {
  return JSON.stringify([eventType, schemaVersion]);
}

@Injectable()
export class IntegrationOutboxHandlerRegistry {
  private readonly handlers = new Map<string, RegisteredHandler>();
  register(handler: IntegrationOutboxHandler): void {
    if (!handler || typeof handler !== 'object') {
      throw new BadRequestException('A valid outbox handler is required.');
    }

    normalizeConsumerName(handler.consumerName);

    const eventType = normalizeEventType(handler.eventType);
    const schemaVersion = normalizeSchemaVersion(handler.schemaVersion);

    if (typeof handler.handle !== 'function') {
      throw new BadRequestException('Outbox handler must implement handle().');
    }

    const key = contractKey(eventType, schemaVersion);

    if (this.handlers.has(key)) {
      throw new BadRequestException(
        `Outbox handler already registered for ${eventType} v${schemaVersion}.`,
      );
    }

    const contract = Object.freeze({ eventType, schemaVersion });

    this.handlers.set(key, {
      contract,
      handler,
    });
  }

  getHandler(
    eventType: string,
    schemaVersion: number,
  ): IntegrationOutboxHandler | undefined {
    const normalizedType = normalizeEventType(eventType);
    const normalizedVersion = normalizeSchemaVersion(schemaVersion);

    return this.handlers.get(
      contractKey(normalizedType, normalizedVersion),
    )?.handler;
  }

  getSupportedContracts(): OutboxEventContract[] {
    return Array.from(this.handlers.values())
      .map(({ contract }) => ({
        eventType: contract.eventType,
        schemaVersion: contract.schemaVersion,
      }))
      .sort(
        (a, b) =>
          a.eventType.localeCompare(b.eventType) ||
          a.schemaVersion - b.schemaVersion,
      );
  }

  hasHandlers(): boolean {
    return this.handlers.size > 0;
  }

  get size(): number {
    return this.handlers.size;
  }
}

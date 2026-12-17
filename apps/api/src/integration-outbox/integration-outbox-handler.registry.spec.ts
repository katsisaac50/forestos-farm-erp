import { BadRequestException } from '@nestjs/common';
import {
  IntegrationOutboxHandler,
  IntegrationOutboxHandlerRegistry,
} from './integration-outbox-handler.registry';

describe('IntegrationOutboxHandlerRegistry', () => {
  let registry: IntegrationOutboxHandlerRegistry;

  const createHandler = (
  eventType = 'harvest.lot.created',
  schemaVersion = 1,
): IntegrationOutboxHandler => ({
  consumerName: 'harvest-analytics',
  eventType,
  schemaVersion,
  handle: jest.fn().mockResolvedValue(undefined),
});

  beforeEach(() => {
    registry = new IntegrationOutboxHandlerRegistry();
  });

  it('starts empty', () => {
    expect(registry.size).toBe(0);
    expect(registry.hasHandlers()).toBe(false);
    expect(registry.getSupportedContracts()).toEqual([]);
  });

  it('registers and resolves an exact event contract', () => {
    const handler = createHandler();

    registry.register(handler);

    expect(registry.getHandler('harvest.lot.created', 1)).toBe(handler);
    expect(registry.size).toBe(1);
    expect(registry.hasHandlers()).toBe(true);
  });

  it('does not resolve an unsupported schema version', () => {
    registry.register(createHandler());

    expect(registry.getHandler('harvest.lot.created', 2)).toBeUndefined();
  });

  it('supports multiple versions of the same event type', () => {
    const versionOne = createHandler('harvest.lot.created', 1);
    const versionTwo = createHandler('harvest.lot.created', 2);

    registry.register(versionOne);
    registry.register(versionTwo);

    expect(registry.getHandler('harvest.lot.created', 1)).toBe(versionOne);
    expect(registry.getHandler('harvest.lot.created', 2)).toBe(versionTwo);
    expect(registry.size).toBe(2);
  });

  it('rejects duplicate event type and schema version registrations', () => {
    registry.register(createHandler());

    expect(() => registry.register(createHandler())).toThrow(
      BadRequestException,
    );
  });

  it('rejects a missing handler object', () => {
    expect(() => registry.register(null as any)).toThrow(
      BadRequestException,
    );
  });

  it('rejects invalid event types', () => {
    expect(() => registry.register(createHandler('   '))).toThrow(
      BadRequestException,
    );
    expect(() => registry.register(createHandler('x'.repeat(161)))).toThrow(
      BadRequestException,
    );
  });

  it('rejects invalid schema versions', () => {
    for (const version of [0, -1, 1.5, NaN, Infinity, 1_000_001]) {
      expect(() =>
        registry.register(createHandler('harvest.lot.created', version)),
      ).toThrow(BadRequestException);
    }
  });

  it('rejects handlers without a handle function', () => {
    const invalid = {
      eventType: 'harvest.lot.created',
      schemaVersion: 1,
    } as any;

    expect(() => registry.register(invalid)).toThrow(BadRequestException);
  });

  it('returns supported contracts in deterministic order', () => {
    registry.register(createHandler('z.event', 1));
    registry.register(createHandler('a.event', 2));
    registry.register(createHandler('a.event', 1));

    expect(registry.getSupportedContracts()).toEqual([
      { eventType: 'a.event', schemaVersion: 1 },
      { eventType: 'a.event', schemaVersion: 2 },
      { eventType: 'z.event', schemaVersion: 1 },
    ]);
  });

  it('returns defensive copies of supported contracts', () => {
    registry.register(createHandler());

    const contracts = registry.getSupportedContracts();
    contracts[0].eventType = 'tampered.event';

    expect(registry.getSupportedContracts()).toEqual([
      { eventType: 'harvest.lot.created', schemaVersion: 1 },
    ]);
  });

  it('normalizes event type whitespace consistently', () => {
    const handler = createHandler(' harvest.lot.created ');

    registry.register(handler);

    expect(registry.getHandler('harvest.lot.created', 1)).toBe(handler);
    expect(registry.getSupportedContracts()).toEqual([
      { eventType: 'harvest.lot.created', schemaVersion: 1 },
    ]);
  });
});
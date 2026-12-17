import type { ClientSession } from 'mongoose';

import { UnitOfWork } from '../common/unit-of-work';
import { IntegrationInboxService } from './integration-inbox.service';
import { IntegrationOutboxDeliveryService } from './integration-outbox-delivery.service';
import { IntegrationOutboxHandlerRegistry } from './integration-outbox-handler.registry';
import { IntegrationOutboxWorkerService } from './integration-outbox-worker.service';

describe('IntegrationOutboxWorkerService', () => {
  let delivery: any;
  let registry: any;
  let worker: IntegrationOutboxWorkerService;
  let unitOfWork: any;
  let inbox: any;
  let session: ClientSession;

  const envKeys = [
    'INTEGRATION_OUTBOX_WORKER_ENABLED',
    'INTEGRATION_OUTBOX_WORKER_ID',
    'INTEGRATION_OUTBOX_WORKER_POLL_INTERVAL_MS',
    'INTEGRATION_OUTBOX_WORKER_BATCH_SIZE',
    'INTEGRATION_OUTBOX_WORKER_CONCURRENCY',
    'INTEGRATION_OUTBOX_WORKER_LEASE_MS',
    'INTEGRATION_OUTBOX_WORKER_MAX_ATTEMPTS',
    'INTEGRATION_OUTBOX_WORKER_RETRY_BASE_MS',
    'INTEGRATION_OUTBOX_WORKER_RETRY_MAX_MS',
  ];

  let originalEnv: Record<string, string | undefined>;

  const event: any = {
    _id: 'outbox-document-1',
    organizationId: 'org-a',
    eventId: 'event-1',
    eventType: 'harvest.lot.created',
    schemaVersion: 1,
    attemptCount: 1,
    lockedBy: 'worker-test',
    lockToken: 'token-1',
    aggregateType: 'harvest-lot',
    aggregateId: 'lot-1',
    sourceModule: 'harvest-intake',
    sourceRecordId: 'lot-1',
    correlationId: 'correlation-1',
    payload: { lotId: 'lot-1' },
    occurredAt: new Date('2026-12-15T00:00:00.000Z'),
    createdAt: new Date('2026-12-15T00:00:01.000Z'),
  };

  const contract = {
    eventType: 'harvest.lot.created',
    schemaVersion: 1,
  };

  function createHandler(
    handle: jest.Mock = jest.fn().mockResolvedValue(undefined),
  ) {
    return {
      consumerName: 'harvest-analytics',
      eventType: contract.eventType,
      schemaVersion: contract.schemaVersion,
      handle,
    };
  }

  function configureWorker(): void {
    process.env.INTEGRATION_OUTBOX_WORKER_BATCH_SIZE = '1';
    process.env.INTEGRATION_OUTBOX_WORKER_CONCURRENCY = '1';
    process.env.INTEGRATION_OUTBOX_WORKER_LEASE_MS = '3000';
    process.env.INTEGRATION_OUTBOX_WORKER_MAX_ATTEMPTS = '5';
    process.env.INTEGRATION_OUTBOX_WORKER_RETRY_BASE_MS = '1000';
    process.env.INTEGRATION_OUTBOX_WORKER_RETRY_MAX_MS = '15000';
  }

  beforeEach(() => {
    originalEnv = {};

    for (const key of envKeys) {
      originalEnv[key] = process.env[key];
      delete process.env[key];
    }

    configureWorker();

    session = {} as ClientSession;

    inbox = {
      executeOnce: jest.fn(
        async (
          _event: any,
          _consumerName: string,
          suppliedSession: ClientSession,
          handler: (session: ClientSession) => Promise<void>,
        ) => {
          await handler(suppliedSession);
          return { status: 'processed' as const };
        },
      ),
    };

    unitOfWork = {
      run: jest.fn(
        async (
          work: (session: ClientSession) => Promise<unknown>,
        ) => work(session),
      ),
    };

    delivery = {
      claimNext: jest.fn().mockResolvedValue(null),
      acknowledge: jest.fn().mockResolvedValue(true),
      recordFailure: jest.fn().mockResolvedValue('retry_scheduled'),
      renewLease: jest.fn().mockResolvedValue(true),
    };

    registry = {
      getSupportedContracts: jest.fn().mockReturnValue([contract]),
      getHandler: jest.fn(),
      hasHandlers: jest.fn().mockReturnValue(true),
    };

    worker = new IntegrationOutboxWorkerService(
      delivery as IntegrationOutboxDeliveryService,
      registry as IntegrationOutboxHandlerRegistry,
      unitOfWork as UnitOfWork,
      inbox as IntegrationInboxService,
    );
  });

  afterEach(() => {
    for (const key of envKeys) {
      const previous = originalEnv[key];

      if (previous === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previous;
      }
    }

    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('does not start when the worker is disabled by default', async () => {
    await worker.onApplicationBootstrap();

    expect(delivery.claimNext).not.toHaveBeenCalled();
  });

  it('fails fast when enabled without registered handlers', async () => {
    process.env.INTEGRATION_OUTBOX_WORKER_ENABLED = 'true';
    registry.getSupportedContracts.mockReturnValue([]);

    await expect(
      worker.onApplicationBootstrap(),
    ).rejects.toThrow('no event handlers are registered');
  });

  it('dispatches a registered event transactionally and acknowledges after execution', async () => {
    const handler = createHandler();

    registry.getHandler.mockReturnValue(handler);
    delivery.claimNext.mockResolvedValueOnce(event);

    const processed = await worker.runOnce();

    expect(processed).toBe(1);
    expect(delivery.claimNext).toHaveBeenCalledTimes(1);

    const [, options] = delivery.claimNext.mock.calls[0];
    expect(options.supportedContracts).toEqual([contract]);

    expect(unitOfWork.run).toHaveBeenCalledTimes(1);
    expect(inbox.executeOnce).toHaveBeenCalledWith(
      event,
      'harvest-analytics',
      session,
      expect.any(Function),
    );

    expect(handler.handle).toHaveBeenCalledWith(event, session);
    expect(delivery.acknowledge).toHaveBeenCalledWith(event);
    expect(delivery.recordFailure).not.toHaveBeenCalled();
  });

  it('records a consumer failure instead of acknowledging it', async () => {
    const handlerError = new Error('Temporary downstream failure');
    const handler = createHandler(
      jest.fn().mockRejectedValue(handlerError),
    );

    registry.getHandler.mockReturnValue(handler);
    delivery.claimNext.mockResolvedValueOnce(event);

    await worker.runOnce();

    expect(delivery.recordFailure).toHaveBeenCalledWith(
      event,
      handlerError,
      expect.objectContaining({
        maxAttempts: 5,
        retryBaseMs: 1000,
      }),
    );

    expect(delivery.acknowledge).not.toHaveBeenCalled();
  });

  it('acknowledges an already-processed event without rerunning the consumer', async () => {
    const handler = createHandler();

    registry.getHandler.mockReturnValue(handler);
    delivery.claimNext.mockResolvedValueOnce(event);

    inbox.executeOnce.mockResolvedValueOnce({
      status: 'already_processed',
    });

    const processed = await worker.runOnce();

    expect(processed).toBe(1);
    expect(unitOfWork.run).toHaveBeenCalledTimes(1);
    expect(inbox.executeOnce).toHaveBeenCalledWith(
      event,
      'harvest-analytics',
      session,
      expect.any(Function),
    );
    expect(handler.handle).not.toHaveBeenCalled();
    expect(delivery.acknowledge).toHaveBeenCalledWith(event);
    expect(delivery.recordFailure).not.toHaveBeenCalled();
  });

  it('records failure when the consumer transaction fails', async () => {
    const transactionError = new Error('Transaction commit failed');
    const handler = createHandler();

    registry.getHandler.mockReturnValue(handler);
    delivery.claimNext.mockResolvedValueOnce(event);
    unitOfWork.run.mockRejectedValueOnce(transactionError);

    await worker.runOnce();

    expect(unitOfWork.run).toHaveBeenCalledTimes(1);
    expect(delivery.recordFailure).toHaveBeenCalledWith(
      event,
      transactionError,
      expect.objectContaining({
        maxAttempts: 5,
        retryBaseMs: 1000,
      }),
    );
    expect(delivery.acknowledge).not.toHaveBeenCalled();
  });

  it('does not acknowledge when lease renewal reports lost ownership', async () => {
    jest.useFakeTimers();

    let releaseHandler!: () => void;

    const handler = createHandler(
      jest.fn().mockImplementation(
        () => new Promise<void>((resolve) => {
          releaseHandler = resolve;
        }),
      ),
    );

    registry.getHandler.mockReturnValue(handler);
    delivery.claimNext.mockResolvedValueOnce(event);
    delivery.renewLease.mockResolvedValue(false);

    const run = worker.runOnce();

    await Promise.resolve();
    await Promise.resolve();

    expect(handler.handle).toHaveBeenCalledWith(event, session);

    await jest.advanceTimersByTimeAsync(1000);

    expect(delivery.renewLease).toHaveBeenCalledWith(event, 3000);

    releaseHandler();
    await run;

    expect(delivery.acknowledge).not.toHaveBeenCalled();
    expect(delivery.recordFailure).not.toHaveBeenCalled();
  });

  it('does not start overlapping polling batches', async () => {
    let releaseClaim!: (value: any) => void;

    delivery.claimNext.mockImplementation(
      () => new Promise((resolve) => {
        releaseClaim = resolve;
      }),
    );

    const first = worker.runOnce();
    const second = worker.runOnce();

    expect(second).toBe(first);
    expect(delivery.claimNext).toHaveBeenCalledTimes(1);

    releaseClaim(null);

    await expect(first).resolves.toBe(0);
  });

  it('waits for the active batch during graceful shutdown', async () => {
    let releaseHandler!: () => void;

    const handler = createHandler(
      jest.fn().mockImplementation(
        () => new Promise<void>((resolve) => {
          releaseHandler = resolve;
        }),
      ),
    );

    registry.getHandler.mockReturnValue(handler);
    delivery.claimNext.mockResolvedValueOnce(event);

    const run = worker.runOnce();

    await Promise.resolve();
    await Promise.resolve();

    expect(handler.handle).toHaveBeenCalled();

    let shutdownFinished = false;

    const shutdown = worker.onModuleDestroy().then(() => {
      shutdownFinished = true;
    });

    await Promise.resolve();

    expect(shutdownFinished).toBe(false);

    releaseHandler();

    await run;
    await shutdown;

    expect(shutdownFinished).toBe(true);
    expect(delivery.acknowledge).toHaveBeenCalledWith(event);
  });
});

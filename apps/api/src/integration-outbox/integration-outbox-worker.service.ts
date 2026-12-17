import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import { UnitOfWork } from '../common/unit-of-work';
import { IntegrationInboxService } from './integration-inbox.service';
import { hostname } from 'os';
import { randomUUID } from 'crypto';

import {
  IntegrationOutboxDeliveryClaim,
  IntegrationOutboxDeliveryService,
  OutboxDeliveryOptions,
} from './integration-outbox-delivery.service';
import {
  IntegrationOutboxEnvelope,
  IntegrationOutboxHandlerRegistry,
} from './integration-outbox-handler.registry';

type WorkerConfig = {
  pollIntervalMs: number;
  batchSize: number;
  concurrency: number;
  leaseMs: number;
  maxAttempts: number;
  retryBaseMs: number;
  retryMaxMs: number;
};

type ClaimedOutboxEvent =
  IntegrationOutboxDeliveryClaim &
  IntegrationOutboxEnvelope;

function readInteger(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const raw = env[name];

  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }

  const normalized = raw.trim();

  if (!/^\d+$/.test(normalized)) {
    throw new Error(`${name} must be a whole number.`);
  }

  const value = Number(normalized);

  if (
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    throw new Error(
      `${name} must be between ${minimum} and ${maximum}.`,
    );
  }

  return value;
}

function readWorkerConfig(env: NodeJS.ProcessEnv): WorkerConfig {
  const retryBaseMs = readInteger(
    env,
    'INTEGRATION_OUTBOX_WORKER_RETRY_BASE_MS',
    1_000,
    100,
    24 * 60 * 60_000,
  );

  const retryMaxMs = readInteger(
    env,
    'INTEGRATION_OUTBOX_WORKER_RETRY_MAX_MS',
    15 * 60_000,
    retryBaseMs,
    7 * 24 * 60 * 60_000,
  );

  return {
    pollIntervalMs: readInteger(
      env,
      'INTEGRATION_OUTBOX_WORKER_POLL_INTERVAL_MS',
      2_000,
      250,
      60_000,
    ),
    batchSize: readInteger(
      env,
      'INTEGRATION_OUTBOX_WORKER_BATCH_SIZE',
      10,
      1,
      100,
    ),
    concurrency: readInteger(
      env,
      'INTEGRATION_OUTBOX_WORKER_CONCURRENCY',
      2,
      1,
      20,
    ),
    leaseMs: readInteger(
      env,
      'INTEGRATION_OUTBOX_WORKER_LEASE_MS',
      60_000,
      3_000,
      60 * 60_000,
    ),
    maxAttempts: readInteger(
      env,
      'INTEGRATION_OUTBOX_WORKER_MAX_ATTEMPTS',
      5,
      1,
      100,
    ),
    retryBaseMs,
    retryMaxMs,
  };
}

@Injectable()
export class IntegrationOutboxWorkerService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(
    IntegrationOutboxWorkerService.name,
  );

  private timer?: ReturnType<typeof setInterval>;
  private runPromise?: Promise<number>;
  private config?: WorkerConfig;
  private workerId?: string;
  private stopping = false;

  constructor(
    private readonly delivery: IntegrationOutboxDeliveryService,
    private readonly registry: IntegrationOutboxHandlerRegistry,
    private readonly unitOfWork: UnitOfWork,
    private readonly inbox: IntegrationInboxService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const enabled = process.env.INTEGRATION_OUTBOX_WORKER_ENABLED;

    if (enabled === undefined || enabled === 'false') {
      return;
    }

    if (enabled !== 'true') {
      throw new Error(
        'INTEGRATION_OUTBOX_WORKER_ENABLED must be true or false.',
      );
    }

    this.config = readWorkerConfig(process.env);

    const contracts = this.registry.getSupportedContracts();

    if (contracts.length === 0) {
      throw new Error(
        'Outbox worker is enabled, but no event handlers are registered.',
      );
    }

    const configuredId =
      process.env.INTEGRATION_OUTBOX_WORKER_ID?.trim();

    this.workerId =
      configuredId ||
      `${hostname()}:${process.pid}:${randomUUID()}`;

    if (this.workerId.length > 160) {
      throw new Error(
        'INTEGRATION_OUTBOX_WORKER_ID must not exceed 160 characters.',
      );
    }

    this.stopping = false;

    this.timer = setInterval(() => {
      void this.runOnce();
    }, this.config.pollIntervalMs);

    this.timer.unref?.();

    this.logger.log(
      `Outbox delivery worker started with ${contracts.length} registered contract(s).`,
    );

    void this.runOnce();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;

    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }

    const activeRun = this.runPromise;

    if (activeRun) {
      await activeRun;
    }

    this.logger.log('Outbox delivery worker stopped.');
  }

  /**
   * Runs one bounded polling batch.
   * Concurrent invocations share the same active run.
   */
  runOnce(): Promise<number> {
    if (this.stopping) {
      return Promise.resolve(0);
    }

    if (this.runPromise) {
      return this.runPromise;
    }

    const config = this.config ?? readWorkerConfig(process.env);

    if (!this.workerId) {
      this.workerId =
        process.env.INTEGRATION_OUTBOX_WORKER_ID?.trim() ||
        `${hostname()}:${process.pid}:${randomUUID()}`;
    }

    let tracked: Promise<number>;

    tracked = this.executeBatch(config).finally(() => {
      if (this.runPromise === tracked) {
        this.runPromise = undefined;
      }
    });

    this.runPromise = tracked;

    return tracked;
  }

  private async executeBatch(
    config: WorkerConfig,
  ): Promise<number> {
    const contracts = this.registry.getSupportedContracts();

    if (contracts.length === 0) {
      return 0;
    }

    let claimAttempts = 0;
    let processed = 0;

    const deliveryOptions: OutboxDeliveryOptions = {
      leaseMs: config.leaseMs,
      maxAttempts: config.maxAttempts,
      retryBaseMs: config.retryBaseMs,
      retryMaxMs: config.retryMaxMs,
      supportedContracts: contracts,
    };

    const lane = async (): Promise<void> => {
      while (!this.stopping) {
        if (claimAttempts >= config.batchSize) {
          return;
        }

        // JavaScript executes this increment synchronously before awaiting.
        claimAttempts += 1;

        let rawClaim: any | null;

        try {
          rawClaim = await this.delivery.claimNext(
            this.workerId!,
            deliveryOptions,
          );
        } catch {
          this.logger.warn(
            'Outbox claim failed. The next polling cycle will retry.',
          );
          return;
        }

        if (!rawClaim) {
          return;
        }

        try {
          await this.processClaim(
            rawClaim as ClaimedOutboxEvent,
            config,
          );
          processed += 1;
        } catch {
          // Leave uncertain claims to expire and be recovered safely.
          this.logger.error(
            'Unexpected outbox processing error. The claim will be recovered after lease expiry.',
          );
        }
      }
    };

    const laneCount = Math.min(
      config.concurrency,
      config.batchSize,
    );

    await Promise.all(
      Array.from({ length: laneCount }, () => lane()),
    );

    return processed;
  }

  private async processClaim(
    claim: ClaimedOutboxEvent,
    config: WorkerConfig,
  ): Promise<void> {
    const handler = this.registry.getHandler(
      claim.eventType,
      claim.schemaVersion,
    );

    if (!handler) {
      await this.recordHandlerFailure(
        claim,
        new Error('No handler is registered for this event contract.'),
        config,
      );
      return;
    }

    let leaseLost = false;
    let handlerFailed = false;
    let handlerError: unknown;

    let heartbeatPromise: Promise<void> | undefined;

    const heartbeatIntervalMs = Math.floor(config.leaseMs / 3);

    const heartbeatTimer = setInterval(() => {
      if (leaseLost || heartbeatPromise) {
        return;
      }

      let renewal: Promise<void>;

      renewal = this.delivery
        .renewLease(claim, config.leaseMs)
        .then((renewed) => {
          if (!renewed) {
            leaseLost = true;
            this.logger.warn(
              'Outbox lease ownership was lost. The event will not be acknowledged by this worker.',
            );
          }
        })
        .catch(() => {
          leaseLost = true;
          this.logger.warn(
            'Outbox lease renewal failed. The worker will not acknowledge this claim.',
          );
        })
        .finally(() => {
          if (heartbeatPromise === renewal) {
            heartbeatPromise = undefined;
          }
        });

      heartbeatPromise = renewal;
    }, heartbeatIntervalMs);

    heartbeatTimer.unref?.();

    try {
      await this.unitOfWork.run((session: ClientSession) =>
        this.inbox.executeOnce(
          claim,
          handler.consumerName,
          session,
          (transactionSession) =>
            handler.handle(claim, transactionSession),
        ),
      );
    } catch (error) {
      handlerFailed = true;
      handlerError = error;
    } finally {
      clearInterval(heartbeatTimer);

      // Do not race an in-flight renewal against acknowledgement/failure.
      if (heartbeatPromise) {
        await heartbeatPromise;
      }
    }

    if (leaseLost) {
      return;
    }

    if (handlerFailed) {
      await this.recordHandlerFailure(
        claim,
        handlerError,
        config,
      );
      return;
    }

    try {
      const acknowledged = await this.delivery.acknowledge(claim);

      if (!acknowledged) {
        this.logger.warn(
          'Outbox acknowledgement was rejected because the claim is no longer owned.',
        );
      }
    } catch {
      // Do not mark a successful handler as failed when acknowledgement
      // is uncertain. Lease expiry permits safe at-least-once redelivery.
      this.logger.error(
        'Outbox acknowledgement failed. The event will be recovered after lease expiry.',
      );
    }
  }

  private async recordHandlerFailure(
    claim: ClaimedOutboxEvent,
    error: unknown,
    config: WorkerConfig,
  ): Promise<void> {
    try {
      const result = await this.delivery.recordFailure(
        claim,
        error,
        {
          leaseMs: config.leaseMs,
          maxAttempts: config.maxAttempts,
          retryBaseMs: config.retryBaseMs,
          retryMaxMs: config.retryMaxMs,
        },
      );

      if (result === 'lease_lost') {
        this.logger.warn(
          'Outbox failure could not be recorded because the claim lease was lost.',
        );
      }
    } catch {
      this.logger.error(
        'Outbox failure transition could not be persisted. Lease expiry will permit recovery.',
      );
    }
  }
}
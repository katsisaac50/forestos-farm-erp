import { Test } from '@nestjs/testing';
import {
  MongooseModule,
  getConnectionToken,
  getModelToken,
} from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';

import {
  IntegrationOutboxEvent,
  IntegrationOutboxEventSchema,
} from './integration-outbox.schema';
import { IntegrationOutboxDeliveryService } from './integration-outbox-delivery.service';

describe('IntegrationOutboxDeliveryService (MongoDB integration)', () => {
  let mongo: MongoMemoryReplSet;
  let conn: Connection;
  let events: Model<any>;
  let service: IntegrationOutboxDeliveryService;

  const orgA = new Types.ObjectId().toHexString();
  const orgB = new Types.ObjectId().toHexString();

  async function createEvent(overrides: Record<string, unknown> = {}) {
    return events.create({
      organizationId: orgA,
      eventId: `event-${new Types.ObjectId().toHexString()}`,
      eventType: 'harvest.lot.created',
      schemaVersion: 1,
      aggregateType: 'harvest_lot',
      aggregateId: 'lot-100',
      sourceModule: 'harvest-intake',
      correlationId: 'integration-test',
      payload: { lotCode: 'LOT-100' },
      status: 'pending',
      attemptCount: 0,
      availableAt: new Date(Date.now() - 1_000),
      createdBy: 'integration-test',
      occurredAt: new Date(),
      ...overrides,
    });
  }

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
    });

    const moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongo.getUri()),
        MongooseModule.forFeature([
          {
            name: IntegrationOutboxEvent.name,
            schema: IntegrationOutboxEventSchema,
          },
        ]),
      ],
      providers: [IntegrationOutboxDeliveryService],
    }).compile();

    service = moduleRef.get(IntegrationOutboxDeliveryService);
    conn = moduleRef.get<Connection>(getConnectionToken());
    events = moduleRef.get(getModelToken(IntegrationOutboxEvent.name));
  }, 180000);

  afterEach(async () => {
    if (events) {
      await events.deleteMany({});
    }
  });

  afterAll(async () => {
    if (conn) {
      await conn.close();
    }

    if (mongo) {
      await mongo.stop();
    }
  });

  it('allows only one of two concurrent workers to claim the same event', async () => {
    const created = await createEvent();

    const [first, second] = await Promise.all([
      service.claimNext('worker-one'),
      service.claimNext('worker-two'),
    ]);

    const claims = [first, second].filter(Boolean);

    expect(claims).toHaveLength(1);
    expect(String(claims[0]._id)).toBe(String(created._id));

    const stored: any = await events.findById(created._id).lean();

    expect(stored.status).toBe('processing');
    expect(stored.attemptCount).toBe(1);
    expect(['worker-one', 'worker-two']).toContain(stored.lockedBy);
    expect(stored.lockToken).toBeTruthy();
  });

  it('reclaims an expired processing lease and replaces its ownership token', async () => {
    const oldToken = 'expired-claim-token';

    const created = await createEvent({
      status: 'processing',
      attemptCount: 1,
      lockedBy: 'worker-crashed',
      lockToken: oldToken,
      lockUntil: new Date(Date.now() - 5_000),
    });

    const reclaimed = await service.claimNext('worker-recovery');

    expect(reclaimed).toBeTruthy();
    expect(String(reclaimed._id)).toBe(String(created._id));
    expect(reclaimed.lockedBy).toBe('worker-recovery');
    expect(reclaimed.lockToken).not.toBe(oldToken);
    expect(reclaimed.attemptCount).toBe(2);
  });

  it('persists acknowledgement and removes the active lease', async () => {
    const created = await createEvent();
    const claim = await service.claimNext('worker-ack');

    expect(claim).toBeTruthy();

    const acknowledged = await service.acknowledge(claim);

    expect(acknowledged).toBe(true);

    const stored: any = await events.findById(created._id).lean();

    expect(stored.status).toBe('delivered');
    expect(stored.deliveredAt).toBeInstanceOf(Date);
    expect(stored.lockedBy).toBeUndefined();
    expect(stored.lockToken).toBeUndefined();
    expect(stored.lockUntil).toBeUndefined();
  });

  it('does not acknowledge an event using another organisation identity', async () => {
    await createEvent();

    const claim = await service.claimNext('worker-tenant-test');
    expect(claim).toBeTruthy();

    const forgedClaim = {
      ...claim,
      organizationId: orgB,
    };

    const acknowledged = await service.acknowledge(forgedClaim);

    expect(acknowledged).toBe(false);

    const stored: any = await events.findById(claim._id).lean();

    expect(stored.organizationId).toBe(orgA);
    expect(stored.status).toBe('processing');
  });

  it('persists retry scheduling and makes the event unavailable until due', async () => {
    await createEvent();

    const claim = await service.claimNext('worker-retry');
    expect(claim).toBeTruthy();

    const failedAt = new Date();
    const result = await service.recordFailure(
      claim,
      new Error('Temporary downstream outage'),
      {
        retryBaseMs: 60_000,
        retryMaxMs: 60_000,
        maxAttempts: 5,
      },
      failedAt,
    );

    expect(result).toBe('retry_scheduled');

    const stored: any = await events.findById(claim._id).lean();

    expect(stored.status).toBe('failed');
    expect(stored.availableAt.getTime()).toBe(
      failedAt.getTime() + 60_000,
    );
    expect(stored.lockToken).toBeUndefined();

    const prematureClaim = await service.claimNext('worker-early');
    expect(prematureClaim).toBeNull();
  });

  it('moves an exhausted event into dead-letter state', async () => {
    await createEvent();

    const claim = await service.claimNext('worker-final');

    const result = await service.recordFailure(
      { ...claim, attemptCount: 3 },
      new Error('Permanent delivery failure'),
      { maxAttempts: 3 },
    );

    expect(result).toBe('dead_letter');

    const stored: any = await events.findById(claim._id).lean();

    expect(stored.status).toBe('dead_letter');
    expect(stored.lastError).toContain('Permanent delivery failure');
    expect(stored.lockToken).toBeUndefined();
  });

  it('does not claim events outside the registered contract set', async () => {
    await createEvent({
      eventType: 'harvest.lot.created',
      schemaVersion: 1,
    });

    const unsupported = await service.claimNext('worker-filter', {
      supportedContracts: [
        { eventType: 'harvest.sale.created', schemaVersion: 1 },
      ],
    });

    expect(unsupported).toBeNull();

    const stored: any = await events.findOne({
      eventType: 'harvest.lot.created',
    }).lean();

    expect(stored.status).toBe('pending');
    expect(stored.attemptCount).toBe(0);
  });
  it('renews an active lease in MongoDB without changing its ownership token', async () => {
    const created = await createEvent();
    const claim = await service.claimNext('worker-heartbeat');

    expect(claim).toBeTruthy();

    const originalToken = claim.lockToken;
    const originalExpiry = claim.lockUntil;

    const renewed = await service.renewLease(claim, 120_000);

    expect(renewed).toBe(true);

    const stored: any = await events.findById(created._id).lean();

    expect(stored.lockToken).toBe(originalToken);
    expect(stored.lockedBy).toBe('worker-heartbeat');
    expect(stored.lockUntil.getTime()).toBeGreaterThan(
      originalExpiry.getTime(),
    );
  });

  it('does not renew a claim after another worker has reclaimed it', async () => {
    const created = await createEvent({
      status: 'processing',
      attemptCount: 1,
      lockedBy: 'worker-old',
      lockToken: 'old-token',
      lockUntil: new Date(Date.now() - 5_000),
    });

    const reclaimed = await service.claimNext('worker-new');

    expect(reclaimed).toBeTruthy();
    expect(reclaimed.lockToken).not.toBe('old-token');

    const oldClaim = {
      ...reclaimed,
      lockedBy: 'worker-old',
      lockToken: 'old-token',
    };

    expect(await service.renewLease(oldClaim, 30_000)).toBe(false);

    const stored: any = await events.findById(created._id).lean();
    expect(stored.lockedBy).toBe('worker-new');
    expect(stored.lockToken).toBe(reclaimed.lockToken);
  });});

import { BadRequestException } from '@nestjs/common';
import {
  IntegrationOutboxDeliveryService,
  IntegrationOutboxDeliveryClaim,
} from './integration-outbox-delivery.service';

describe('IntegrationOutboxDeliveryService', () => {
  let model: any;
  let service: IntegrationOutboxDeliveryService;

  const claim: IntegrationOutboxDeliveryClaim = {
    _id: 'event-document-1',
    organizationId: 'org-a',
    eventId: 'event-1',
    eventType: 'harvest.lot.created',
    schemaVersion: 1,
    attemptCount: 1,
    lockedBy: 'worker-a',
    lockToken: 'claim-token-a',
  };

  function query(result: any) {
    return {
      lean: jest.fn().mockResolvedValue(result),
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();

    model = {
      findOneAndUpdate: jest.fn().mockReturnValue(query(null)),
    };

    service = new IntegrationOutboxDeliveryService(model);
  });

  it('atomically claims the oldest eligible event and assigns a lease', async () => {
    const event = { ...claim, status: 'processing' };
    model.findOneAndUpdate.mockReturnValue(query(event));

    const result = await service.claimNext('worker-a');

    expect(result).toBe(event);
    expect(model.findOneAndUpdate).toHaveBeenCalledTimes(1);

    const [filter, update, options] =
      model.findOneAndUpdate.mock.calls[0];

    expect(filter.$or).toHaveLength(2);
    expect(filter.$or[0]).toEqual({
      status: { $in: ['pending', 'failed'] },
      availableAt: { $lte: expect.any(Date) },
    });
    expect(filter.$or[1].status).toBe('processing');

    expect(update.$set).toEqual(expect.objectContaining({
      status: 'processing',
      lockedBy: 'worker-a',
      lockToken: expect.any(String),
      lockUntil: expect.any(Date),
    }));
    expect(update.$inc).toEqual({ attemptCount: 1 });
    expect(options).toEqual({
      new: true,
      sort: { availableAt: 1, createdAt: 1, _id: 1 },
    });
  });

  it('returns null when no event is eligible', async () => {
    expect(await service.claimNext('worker-a')).toBeNull();
  });

  it('restricts claims to explicitly supported event contracts', async () => {
    await service.claimNext('worker-a', {
      supportedContracts: [
        { eventType: 'harvest.lot.created', schemaVersion: 1 },
        { eventType: 'harvest.sale.created', schemaVersion: 1 },
      ],
    });

    const [filter] = model.findOneAndUpdate.mock.calls[0];
    expect(filter.$and).toHaveLength(2);
    expect(filter.$and[1].$or).toEqual([
      { eventType: 'harvest.lot.created', schemaVersion: 1 },
      { eventType: 'harvest.sale.created', schemaVersion: 1 },
    ]);
  });

  it('rejects empty or malformed supported event contracts', async () => {
    await expect(
      service.claimNext('worker-a', { supportedContracts: [] }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.claimNext('worker-a', {
        supportedContracts: [
          { eventType: 'harvest.lot.created', schemaVersion: 0 },
        ],
      }),
    ).rejects.toThrow(BadRequestException);

    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects invalid worker identity and lease duration', async () => {
    await expect(service.claimNext('')).rejects.toThrow(BadRequestException);
    await expect(
      service.claimNext('worker-a', { leaseMs: 10 }),
    ).rejects.toThrow(BadRequestException);

    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('acknowledges only the event owned by the active claim', async () => {
    model.findOneAndUpdate.mockReturnValue(query({ _id: claim._id }));

    const result = await service.acknowledge(claim);

    expect(result).toBe(true);

    const [filter, update] = model.findOneAndUpdate.mock.calls[0];

    expect(filter).toEqual(expect.objectContaining({
      _id: claim._id,
      organizationId: claim.organizationId,
      status: 'processing',
      lockedBy: claim.lockedBy,
      lockToken: claim.lockToken,
      lockUntil: { $gt: expect.any(Date) },
    }));

    expect(update.$set.status).toBe('delivered');
    expect(update.$set.deliveredAt).toBeInstanceOf(Date);
    expect(update.$unset).toEqual({
      lockedBy: 1,
      lockToken: 1,
      lockUntil: 1,
    });
  });

  it('returns false when acknowledgement loses ownership', async () => {
    model.findOneAndUpdate.mockReturnValue(query(null));

    expect(await service.acknowledge(claim)).toBe(false);
  });

  it('schedules a bounded exponential retry and releases the lease', async () => {
    model.findOneAndUpdate.mockReturnValue(query({ _id: claim._id }));

    const failedAt = new Date('2026-12-14T12:00:00.000Z');
    const result = await service.recordFailure(
      claim,
      new Error('Temporary downstream failure'),
      { retryBaseMs: 1_000, retryMaxMs: 10_000, maxAttempts: 5 },
      failedAt,
    );

    expect(result).toBe('retry_scheduled');

    const [filter, update] = model.findOneAndUpdate.mock.calls[0];

    expect(filter.organizationId).toBe(claim.organizationId);
    expect(filter.lockToken).toBe(claim.lockToken);
    expect(update.$set).toEqual({
      status: 'failed',
      lastError: 'Temporary downstream failure',
      availableAt: new Date(failedAt.getTime() + 1_000),
    });
    expect(update.$unset).toEqual({
      lockedBy: 1,
      lockToken: 1,
      lockUntil: 1,
    });
  });

  it('moves an event to dead-letter at the configured attempt limit', async () => {
    model.findOneAndUpdate.mockReturnValue(query({ _id: claim._id }));

    const finalClaim = { ...claim, attemptCount: 5 };
    const result = await service.recordFailure(
      finalClaim,
      new Error('Permanent handler failure'),
      { maxAttempts: 5 },
    );

    expect(result).toBe('dead_letter');

    const [, update] = model.findOneAndUpdate.mock.calls[0];
    expect(update.$set.status).toBe('dead_letter');
    expect(update.$set.availableAt).toBeUndefined();
  });

  it('does not let an expired or superseded claim update the event', async () => {
    model.findOneAndUpdate.mockReturnValue(query(null));

    const result = await service.recordFailure(
      claim,
      new Error('Late failure'),
    );

    expect(result).toBe('lease_lost');
  });

  it('rejects malformed claims and invalid retry configuration', async () => {
    await expect(
      service.acknowledge({ ...claim, lockToken: '' }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.recordFailure(claim, new Error('failure'), {
        retryBaseMs: 10,
      }),
    ).rejects.toThrow(BadRequestException);

    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('renews only the active claim owned by the worker', async () => {
    model.findOneAndUpdate.mockReturnValue(query({ _id: claim._id }));

    const result = await service.renewLease(claim, 30_000);

    expect(result).toBe(true);

    const [filter, update] = model.findOneAndUpdate.mock.calls[0];

    expect(filter).toEqual(expect.objectContaining({
      _id: claim._id,
      organizationId: claim.organizationId,
      status: 'processing',
      lockedBy: claim.lockedBy,
      lockToken: claim.lockToken,
      lockUntil: { $gt: expect.any(Date) },
    }));

    expect(update.$set.lockUntil).toBeInstanceOf(Date);
  });

  it('does not renew an expired or superseded claim', async () => {
    model.findOneAndUpdate.mockReturnValue(query(null));

    expect(await service.renewLease(claim, 30_000)).toBe(false);
  });

  it('rejects invalid lease renewal durations', async () => {
    await expect(service.renewLease(claim, 10))
      .rejects.toThrow(BadRequestException);

    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });});

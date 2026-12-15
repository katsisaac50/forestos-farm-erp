import { BadRequestException, ConflictException } from '@nestjs/common';
import { IntegrationOutboxService } from './integration-outbox.service';

describe('IntegrationOutboxService', () => {
  const context: any = {
    organizationId: 'org-a',
    userId: 'user-a',
    roles: [],
  };

  const session: any = {
    inTransaction: jest.fn().mockReturnValue(true),
  };

  const input: any = {
    eventId: 'harvest-lot:lot-100:created:v1',
    eventType: 'harvest.lot.created',
    schemaVersion: 1,
    aggregateType: 'harvest_lot',
    aggregateId: 'lot-100',
    sourceModule: 'harvest-intake',
    sourceRecordId: 'lot-100',
    correlationId: 'request-100',
    payload: {
      lotCode: 'LOT-100',
      quantity: 120,
      unit: 'm3',
    },
  };

  let model: any;
  let service: IntegrationOutboxService;

  function findQuery(result: any) {
    return {
      session: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(result),
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();

    model = {
      findOne: jest.fn().mockReturnValue(findQuery(null)),
      create: jest.fn().mockResolvedValue([
        {
          toObject: () => ({
            ...input,
            organizationId: 'org-a',
            status: 'pending',
          }),
        },
      ]),
    };

    service = new IntegrationOutboxService(model);
    session.inTransaction.mockReturnValue(true);
  });

  it('requires an active MongoDB transaction', async () => {
    session.inTransaction.mockReturnValue(false);

    await expect(
      service.enqueue(context, input, session),
    ).rejects.toThrow(BadRequestException);

    expect(model.create).not.toHaveBeenCalled();
  });

  it('requires valid organisation context', async () => {
    await expect(
      service.enqueue(undefined as any, input, session),
    ).rejects.toThrow();

    expect(model.create).not.toHaveBeenCalled();
  });

  it('rejects invalid schema versions', async () => {
    await expect(
      service.enqueue(context, { ...input, schemaVersion: 0 }, session),
    ).rejects.toThrow(BadRequestException);

    expect(model.create).not.toHaveBeenCalled();
  });

  it('rejects array payloads', async () => {
    await expect(
      service.enqueue(context, { ...input, payload: [] }, session),
    ).rejects.toThrow(BadRequestException);

    expect(model.create).not.toHaveBeenCalled();
  });

  it('rejects non-finite numbers in event payloads', async () => {
    await expect(
      service.enqueue(
        context,
        { ...input, payload: { amount: Number.NaN } },
        session,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(model.create).not.toHaveBeenCalled();
  });

  it('rejects nested Date objects in event payloads', async () => {
    await expect(
      service.enqueue(
        context,
        { ...input, payload: { recordedAt: new Date() } },
        session,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(model.create).not.toHaveBeenCalled();
  });

  it('rejects undefined values in event payloads', async () => {
    await expect(
      service.enqueue(
        context,
        { ...input, payload: { value: undefined } },
        session,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(model.create).not.toHaveBeenCalled();
  });

  it('rejects circular event payloads', async () => {
    const circular: any = {};
    circular.self = circular;

    await expect(
      service.enqueue(
        context,
        { ...input, payload: circular },
        session,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(model.create).not.toHaveBeenCalled();
  });

  it('rejects invalid occurrence timestamps', async () => {
    await expect(
      service.enqueue(
        context,
        { ...input, occurredAt: new Date('invalid') },
        session,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(model.findOne).not.toHaveBeenCalled();
    expect(model.create).not.toHaveBeenCalled();
  });
  it('creates a tenant-scoped event using the caller session', async () => {
    await service.enqueue(context, input, session);

    expect(model.findOne).toHaveBeenCalledWith({
      organizationId: 'org-a',
      eventId: input.eventId,
    });

    expect(model.create).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          organizationId: 'org-a',
          eventId: input.eventId,
          eventType: input.eventType,
          schemaVersion: 1,
          aggregateType: 'harvest_lot',
          aggregateId: 'lot-100',
          sourceModule: 'harvest-intake',
          createdBy: 'user-a',
          status: 'pending',
          attemptCount: 0,
        }),
      ],
      { session },
    );
  });

  it('returns an existing identical event without creating a duplicate', async () => {
    const existing = {
      ...input,
      organizationId: 'org-a',
    };

    model.findOne.mockReturnValue(findQuery(existing));

    const result = await service.enqueue(context, input, session);

    expect(result).toBe(existing);
    expect(model.create).not.toHaveBeenCalled();
  });

  it('rejects reuse of an event ID with different content', async () => {
    const existing = {
      ...input,
      organizationId: 'org-a',
    };

    model.findOne.mockReturnValue(findQuery(existing));

    await expect(
      service.enqueue(
        context,
        {
          ...input,
          payload: { lotCode: 'LOT-100', quantity: 999 },
        },
        session,
      ),
    ).rejects.toThrow(ConflictException);

    expect(model.create).not.toHaveBeenCalled();
  });

  it('propagates duplicate-key errors so the caller can retry the whole transaction', async () => {
    const duplicateKeyError: any = new Error('Duplicate key');
    duplicateKeyError.code = 11000;

    model.create.mockRejectedValue(duplicateKeyError);

    await expect(
      service.enqueue(context, input, session),
    ).rejects.toBe(duplicateKeyError);

    expect(model.findOne).toHaveBeenCalledTimes(1);
    expect(model.create).toHaveBeenCalledTimes(1);
  });
  it('treats object key ordering as equivalent for idempotent retries', async () => {
    const existing = {
      ...input,
      organizationId: 'org-a',
      payload: {
        unit: 'm3',
        quantity: 120,
        lotCode: 'LOT-100',
      },
    };

    model.findOne.mockReturnValue(findQuery(existing));

    const result = await service.enqueue(context, input, session);

    expect(result).toBe(existing);
    expect(model.create).not.toHaveBeenCalled();
  });
});

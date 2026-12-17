import type { ClientSession } from 'mongoose';
import { IntegrationInboxService } from './integration-inbox.service';

describe('IntegrationInboxService', () => {
  let model: any;
  let service: IntegrationInboxService;
  let session: any;

  const event: any = {
    organizationId: 'org-a',
    eventId: 'event-1',
    eventType: 'harvest.lot.created',
    schemaVersion: 1,
    sourceModule: 'harvest-intake',
    payload: { lotId: 'lot-1' },
  };

  function configureFindOne(result: any): void {
    const query = {
      session: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(result),
    };

    model.findOne.mockReturnValue(query);
  }

  beforeEach(() => {
    model = {
      findOne: jest.fn(),
      create: jest.fn().mockResolvedValue([{ _id: 'inbox-1' }]),
    };

    session = {
      withTransaction: jest.fn(),
      inTransaction: jest.fn().mockReturnValue(true),
    };

    service = new IntegrationInboxService(model);
    configureFindOne(null);
  });

  it('records the inbox identity and runs the handler in the supplied session', async () => {
    const handler = jest.fn().mockResolvedValue(undefined);

    await expect(
      service.executeOnce(event, 'harvest-analytics', session, handler),
    ).resolves.toEqual({ status: 'processed' });

    expect(model.findOne).toHaveBeenCalledWith({
      organizationId: 'org-a',
      eventId: 'event-1',
      consumerName: 'harvest-analytics',
    });

    expect(model.create).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          organizationId: 'org-a',
          eventId: 'event-1',
          consumerName: 'harvest-analytics',
          eventType: 'harvest.lot.created',
          schemaVersion: 1,
          sourceModule: 'harvest-intake',
        }),
      ],
      { session },
    );

    expect(handler).toHaveBeenCalledWith(session);
  });

  it('does not execute the handler again when the inbox record exists', async () => {
    configureFindOne({ _id: 'existing-inbox-record' });
    const handler = jest.fn();

    await expect(
      service.executeOnce(event, 'harvest-analytics', session, handler),
    ).resolves.toEqual({ status: 'already_processed' });

    expect(model.create).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it('propagates handler failure so the caller transaction can roll back', async () => {
    const failure = new Error('Downstream write failed');
    const handler = jest.fn().mockRejectedValue(failure);

    await expect(
      service.executeOnce(event, 'harvest-analytics', session, handler),
    ).rejects.toBe(failure);

    expect(model.create).toHaveBeenCalled();
  });

  it('rejects missing tenant identity', async () => {
    await expect(
      service.executeOnce(
        { ...event, organizationId: ' ' },
        'harvest-analytics',
        session,
        jest.fn(),
      ),
    ).rejects.toThrow('organizationId is invalid.');

    expect(model.create).not.toHaveBeenCalled();
  });

  it('rejects a missing transaction session', async () => {
    await expect(
      service.executeOnce(
        event,
        'harvest-analytics',
        null as unknown as ClientSession,
        jest.fn(),
      ),
    ).rejects.toThrow('An active MongoDB transaction session is required.');

    expect(model.create).not.toHaveBeenCalled();
  });

  it('rejects an invalid consumer identity', async () => {
    await expect(
      service.executeOnce(event, ' ', session, jest.fn()),
    ).rejects.toThrow('consumerName is invalid.');

    expect(model.create).not.toHaveBeenCalled();
  });
});

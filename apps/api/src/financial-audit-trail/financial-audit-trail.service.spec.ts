import { BadRequestException } from '@nestjs/common';
import { FinancialAuditTrailService } from './financial-audit-trail.service';

describe('FinancialAuditTrailService', () => {
  const context = {
    organizationId: 'ORG-A',
    userId: 'USER-A',
    roles: ['owner'],
  };

  let service: FinancialAuditTrailService;
  let entries: any;
  let evidence: any;
  let actions: any;
  let investigations: any;
  let reconciliations: any;
  let transactions: any;

  const query = (result: any[] = []) => ({
    find: jest.fn(),
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(result),
  });

  beforeEach(() => {
    entries = {
      find: jest.fn().mockReturnValue(query()),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };

    evidence = {
      find: jest.fn().mockReturnValue(query()),
    };

    actions = {
      find: jest.fn().mockReturnValue(query()),
    };

    investigations = {
      find: jest.fn().mockReturnValue(query()),
    };

    reconciliations = {
      find: jest.fn().mockReturnValue(query()),
    };

    transactions = {
      find: jest.fn().mockReturnValue(query()),
    };

    service = new FinancialAuditTrailService(
      entries,
      evidence,
      actions,
      investigations,
      reconciliations,
      transactions,
    );
  });

  it('scopes all five source collections to the active organisation', async () => {
    await service.list(context, '2026-12');

    for (const model of [
      transactions,
      investigations,
      actions,
      evidence,
      reconciliations,
    ]) {
      expect(model.find).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: 'ORG-A',
        }),
      );
    }
  });

  it('scopes the audit listing to the active organisation', async () => {
    await service.list(
      context,
      '2026-12',
      'Evidence',
      'EVD-001',
    );

    expect(entries.find).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'ORG-A',
        month: '2026-12',
        entityType: 'Evidence',
        entityReference: 'EVD-001',
      }),
    );
  });

  it('writes audit records using a tenant-scoped upsert filter', async () => {
    transactions.find.mockReturnValue(
      query([
        {
          _id: 'TX-001',
          transactionId: 'FIN-001',
          direction: 'Expense',
          amountUgx: 25000,
          description: 'Office supplies',
          date: new Date('2026-12-10T10:00:00.000Z'),
        },
      ]),
    );

    await service.list(context, '2026-12');

    expect(entries.updateOne).toHaveBeenCalledWith(
  expect.objectContaining({
    organizationId: 'ORG-A',
    auditEntryId: expect.stringMatching(/^AUD-[A-F0-9]{64}$/),
  }),
  expect.objectContaining({
    $set: expect.objectContaining({
      month: '2026-12',
      entityType: 'Transaction',
      entityReference: 'FIN-001',
      eventType: 'Transaction snapshot',
      summary: expect.stringContaining('Office supplies'),
    }),
    $setOnInsert: expect.objectContaining({
      organizationId: 'ORG-A',
      createdBy: 'USER-A',
      auditEntryId: expect.stringMatching(/^AUD-[A-F0-9]{64}$/),
    }),
  }),
  { upsert: true },
);
  });

  it('generates stable audit identifiers on repeated synchronisation', async () => {
    transactions.find.mockReturnValue(
      query([
        {
          _id: 'TX-002',
          transactionId: 'FIN-002',
          direction: 'Income',
          amountUgx: 50000,
          description: 'Service income',
          date: new Date('2026-12-11T10:00:00.000Z'),
        },
      ]),
    );

    await service.list(context, '2026-12');
    await service.list(context, '2026-12');

    expect(entries.updateOne).toHaveBeenCalledTimes(2);

    const firstFilter = entries.updateOne.mock.calls[0][0];
    const secondFilter = entries.updateOne.mock.calls[1][0];

    expect(firstFilter.auditEntryId).toBe(secondFilter.auditEntryId);
    expect(firstFilter.organizationId).toBe('ORG-A');
    expect(secondFilter.organizationId).toBe('ORG-A');
  });

  it('rejects invalid month values before querying source collections', async () => {
    await expect(
      service.list(context, '2026-13'),
    ).rejects.toThrow(BadRequestException);

    expect(transactions.find).not.toHaveBeenCalled();
    expect(entries.find).not.toHaveBeenCalled();
  });
});

import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { FinancialReconciliationService } from './financial-reconciliation.service';

describe('FinancialReconciliationService', () => {
  let service: FinancialReconciliationService;
  let reconciliations: any;
  let transactions: any;
  let audit: any;
  let uow: any;

  const session = { id: 'test-session' };

  const context = {
    organizationId: '6aec29f09b731c98872ca3d6',
    userId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    roles: ['owner'],
  };

  const user = { email: '  OWNER@EXAMPLE.INVALID  ' };

  function makeQuery(value: any) {
    const query: any = {
      sort: jest.fn(() => query),
      limit: jest.fn(() => query),
      lean: jest.fn(() => Promise.resolve(value)),
      session: jest.fn(() => query),
      then: (resolve: any, reject: any) =>
        Promise.resolve(value).then(resolve, reject),
    };

    return query;
  }

  const validDto = () => ({
    accountName: ' Main bank ',
    accountType: 'Bank',
    month: '2026-11',
    openingBalanceUgx: 100000,
    statementClosingBalanceUgx: 125000,
    statementIncomeUgx: 40000,
    statementExpenseUgx: 15000,
    notes: 'November statement',
  });

  beforeEach(() => {
    reconciliations = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
    };

    transactions = {
      find: jest.fn(),
    };

    audit = {
      recordForTenant: jest.fn().mockResolvedValue(undefined),
    };

    uow = {
      run: jest.fn(async (work: any) => work(session)),
    };

    service = new FinancialReconciliationService(
      reconciliations,
      transactions,
      audit,
      uow,
    );
  });

  it('lists only records belonging to the supplied organization', async () => {
    const rows = [{ accountName: 'Main bank' }];
    const query = makeQuery(rows);
    reconciliations.find.mockReturnValue(query);

    await expect(service.list(undefined, context)).resolves.toEqual(rows);

    expect(reconciliations.find).toHaveBeenCalledWith({
      organizationId: context.organizationId,
    });

    expect(query.sort).toHaveBeenCalledWith({
      month: -1,
      accountName: 1,
    });

    expect(query.limit).toHaveBeenCalledWith(300);
    expect(query.lean).toHaveBeenCalled();
  });

  it('applies the month filter within the organization', async () => {
    const query = makeQuery([]);
    reconciliations.find.mockReturnValue(query);

    await service.list('2026-11', context);

    expect(reconciliations.find).toHaveBeenCalledWith({
      organizationId: context.organizationId,
      month: '2026-11',
    });
  });

  it('rejects an invalid month filter', async () => {
    await expect(
      service.list('2026-13', context),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(reconciliations.find).not.toHaveBeenCalled();
  });

  it('rejects a missing authenticated email', async () => {
    await expect(
      service.create(validDto() as any, {}, context),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(uow.run).not.toHaveBeenCalled();
  });

  it('rejects an invalid month during creation', async () => {
    await expect(
      service.create(
        { ...validDto(), month: '2026-00' } as any,
        user,
        context,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(uow.run).not.toHaveBeenCalled();
  });

  it('rejects negative or non-finite amounts', async () => {
    await expect(
      service.create(
        { ...validDto(), openingBalanceUgx: -1 } as any,
        user,
        context,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.create(
        { ...validDto(), statementIncomeUgx: Number.NaN } as any,
        user,
        context,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(uow.run).not.toHaveBeenCalled();
  });

  it('creates a tenant-scoped reconciliation and audits in the same transaction', async () => {
    reconciliations.findOne.mockReturnValue(makeQuery(null));

    transactions.find.mockReturnValue(
      makeQuery([
        { direction: 'Income', amountUgx: 30000 },
        { direction: 'Expense', amountUgx: 12000 },
        { direction: 'Transfer', amountUgx: 5000 },
      ]),
    );

    const createdRecord = {
      _id: 'bbbbbbbbbbbbbbbbbbbbbbbb',
      accountName: 'Main bank',
      month: '2026-11',
    };

    reconciliations.create.mockResolvedValue([createdRecord]);

    const dto = {
      ...validDto(),
      organizationId: 'untrusted-organization',
      tenantId: 'untrusted-tenant',
      preparedBy: 'untrusted@example.invalid',
      ledgerIncomeUgx: 999999,
      reviewed: true,
    };

    const result = await service.create(dto as any, user, context);

    expect(result).toBe(createdRecord);

    expect(reconciliations.findOne).toHaveBeenCalledWith({
      organizationId: context.organizationId,
      accountName: 'Main bank',
      month: '2026-11',
    });

    const transactionFilter = transactions.find.mock.calls[0][0];

    expect(transactionFilter.organizationId).toBe(context.organizationId);
    expect(transactionFilter.date.$gte).toEqual(new Date('2026-11-01T00:00:00.000Z'));
    expect(transactionFilter.date.$lt).toEqual(new Date('2026-12-01T00:00:00.000Z'));

    expect(reconciliations.findOne.mock.results[0].value.session)
      .toHaveBeenCalledWith(session);

    expect(transactions.find.mock.results[0].value.session)
      .toHaveBeenCalledWith(session);

    const [documents, options] = reconciliations.create.mock.calls[0];

    expect(options.session).toBe(session);
    expect(documents[0].organizationId).toBe(context.organizationId);
    expect(documents[0].accountName).toBe('Main bank');
    expect(documents[0].preparedBy).toBe('owner@example.invalid');
    expect(documents[0].ledgerIncomeUgx).toBe(30000);
    expect(documents[0].ledgerExpenseUgx).toBe(12000);
    expect(documents[0].expectedClosingBalanceUgx).toBe(125000);
    expect(documents[0].closingDifferenceUgx).toBe(0);
    expect(documents[0].status).toBe('Matched');
    expect(documents[0].reviewed).toBe(false);

    expect(documents[0].tenantId).toBeUndefined();
    expect(documents[0].preparedBy).not.toBe('untrusted@example.invalid');

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      {
        tenantId: context.organizationId,
        actorEmail: 'owner@example.invalid',
      },
      'created',
      'financial_reconciliation',
      createdRecord._id,
      expect.any(String),
      expect.objectContaining({
        organizationId: context.organizationId,
        month: '2026-11',
        accountName: 'Main bank',
        status: 'Matched',
      }),
      session,
    );
  });

  it('rejects a duplicate reconciliation within the same tenant', async () => {
    reconciliations.findOne.mockReturnValue(
      makeQuery({ _id: 'existing-record' }),
    );

    await expect(
      service.create(validDto() as any, user, context),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(transactions.find).not.toHaveBeenCalled();
    expect(reconciliations.create).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('propagates an audit failure during creation', async () => {
    reconciliations.findOne.mockReturnValue(makeQuery(null));
    transactions.find.mockReturnValue(makeQuery([]));
    reconciliations.create.mockResolvedValue([
      { _id: 'bbbbbbbbbbbbbbbbbbbbbbbb' },
    ]);

    audit.recordForTenant.mockRejectedValue(
      new Error('Audit storage unavailable'),
    );

    await expect(
      service.create(validDto() as any, user, context),
    ).rejects.toThrow('Audit storage unavailable');

    expect(uow.run).toHaveBeenCalled();
    expect(audit.recordForTenant).toHaveBeenCalled();
  });

  it('reviews a tenant-owned record and audits in the same transaction', async () => {
    const record: any = {
      _id: 'bbbbbbbbbbbbbbbbbbbbbbbb',
      accountName: 'Main bank',
      month: '2026-11',
      status: 'Difference found',
      reviewed: false,
      notes: 'Original note',
      save: jest.fn().mockResolvedValue(undefined),
      toObject: jest.fn().mockReturnValue({ reviewed: true }),
    };

    const query = makeQuery(record);
    reconciliations.findOne.mockReturnValue(query);

    await expect(
      service.review(
        'bbbbbbbbbbbbbbbbbbbbbbbb',
        user,
        'Checked against statement',
        context,
      ),
    ).resolves.toEqual({ reviewed: true });

    expect(reconciliations.findOne).toHaveBeenCalledWith({
      organizationId: context.organizationId,
      _id: 'bbbbbbbbbbbbbbbbbbbbbbbb',
    });

    expect(query.session).toHaveBeenCalledWith(session);
    expect(record.reviewed).toBe(true);
    expect(record.reviewedBy).toBe('owner@example.invalid');
    expect(record.reviewedAt).toBeInstanceOf(Date);
    expect(record.notes).toBe(
      'Original note | Review: Checked against statement',
    );
    expect(record.status).toBe('Needs review');

    expect(record.save).toHaveBeenCalledWith({ session });

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      {
        tenantId: context.organizationId,
        actorEmail: 'owner@example.invalid',
      },
      'reviewed',
      'financial_reconciliation',
      record._id,
      expect.any(String),
      expect.objectContaining({
        organizationId: context.organizationId,
        month: '2026-11',
        status: 'Needs review',
      }),
      session,
    );
  });

  it('returns NotFound for a record outside the tenant scope', async () => {
    reconciliations.findOne.mockReturnValue(makeQuery(null));

    await expect(
      service.review(
        'bbbbbbbbbbbbbbbbbbbbbbbb',
        user,
        undefined,
        context,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('rejects a malformed reconciliation ID', async () => {
    await expect(
      service.review('not-an-object-id', user, undefined, context),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(reconciliations.findOne).not.toHaveBeenCalled();
  });

  it('propagates an audit failure during review', async () => {
    const record: any = {
      _id: 'bbbbbbbbbbbbbbbbbbbbbbbb',
      accountName: 'Main bank',
      month: '2026-11',
      status: 'Matched',
      save: jest.fn().mockResolvedValue(undefined),
      toObject: jest.fn().mockReturnValue({}),
    };

    reconciliations.findOne.mockReturnValue(makeQuery(record));

    audit.recordForTenant.mockRejectedValue(
      new Error('Audit storage unavailable'),
    );

    await expect(
      service.review(
        'bbbbbbbbbbbbbbbbbbbbbbbb',
        user,
        undefined,
        context,
      ),
    ).rejects.toThrow('Audit storage unavailable');

    expect(record.save).toHaveBeenCalledWith({ session });
  });
});
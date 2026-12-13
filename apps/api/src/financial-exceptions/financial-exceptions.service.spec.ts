import { BadRequestException } from '@nestjs/common';
import { FinancialExceptionsService } from './financial-exceptions.service';

describe('FinancialExceptionsService', () => {
  const organizationId = '6aec29f09b731c98872ca3d6';

  const context = {
    organizationId,
    userId: '6aec29f09b731c98872ca3d7',
    roles: ['owner'],
  };

  const transactionDate = new Date('2026-11-15T10:00:00.000Z');

  const transactionRows = [
    {
      _id: 'tx-1',
      transactionId: 'TX-001',
      date: transactionDate,
      direction: 'Expense',
      amountUgx: 100,
      category: 'Fuel',
      description: 'Fuel purchase',
      receiptReference: '',
    },
    {
      _id: 'tx-2',
      transactionId: 'TX-002',
      date: transactionDate,
      direction: 'Expense',
      amountUgx: 100,
      category: 'Fuel',
      description: 'Fuel purchase',
      receiptReference: '',
    },
  ];

  const reconciliationRows = [
    {
      _id: 'rec-1',
      accountName: 'Operating account',
      accountType: 'Bank',
      month: '2026-11',
      closingDifferenceUgx: 5,
      status: 'Needs review',
      reviewed: false,
      notes: 'Review balance difference',
    },
  ];

  const importRows = [
    {
      importId: 'IMP-001',
      accountName: 'Operating account',
      accountType: 'Bank',
      fileName: 'november.csv',
      rowCount: 3,
    },
  ];

  const statementRows = [
    {
      _id: 'row-1',
      importId: 'IMP-001',
      rowNumber: 1,
      matchStatus: 'Matched',
      amountUgx: 100,
      direction: 'Expense',
      description: 'Fuel purchase',
    },
    {
      _id: 'row-2',
      importId: 'IMP-001',
      rowNumber: 2,
      matchStatus: 'Suggested',
      amountUgx: 200,
      direction: 'Expense',
      description: 'Supplies',
      matchReason: 'Possible match',
    },
    {
      _id: 'row-3',
      importId: 'IMP-001',
      rowNumber: 3,
      matchStatus: 'Unmatched',
      amountUgx: 300,
      direction: 'Income',
      description: 'Customer payment',
      reference: 'REF-3',
    },
  ];

  function makeQuery(value: any) {
    return {
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(value),
    };
  }

  let tx: { find: jest.Mock };
  let rec: { find: jest.Mock };
  let imports: { find: jest.Mock };
  let rows: { find: jest.Mock };
  let service: FinancialExceptionsService;

  beforeEach(() => {
    tx = {
      find: jest.fn().mockImplementation(() => makeQuery(transactionRows)),
    };

    rec = {
      find: jest.fn().mockImplementation(() => makeQuery(reconciliationRows)),
    };

    imports = {
      find: jest.fn().mockImplementation(() => makeQuery(importRows)),
    };

    rows = {
      find: jest.fn().mockImplementation(() => makeQuery(statementRows)),
    };

    service = new FinancialExceptionsService(
      tx as any,
      rec as any,
      imports as any,
      rows as any,
    );
  });

  it('requires a valid organization context', async () => {
    await expect(
      service.report('2026-11', undefined as any),
    ).rejects.toThrow();

    expect(tx.find).not.toHaveBeenCalled();
    expect(rec.find).not.toHaveBeenCalled();
    expect(imports.find).not.toHaveBeenCalled();
  });

  it('rejects an invalid month before querying collections', async () => {
    await expect(
      service.report('2026-13', context as any),
    ).rejects.toThrow(BadRequestException);

    expect(tx.find).not.toHaveBeenCalled();
    expect(rec.find).not.toHaveBeenCalled();
    expect(imports.find).not.toHaveBeenCalled();
  });

  it('scopes all four collection queries to the canonical organization', async () => {
    await service.report('2026-11', context as any);

    const txFilter = tx.find.mock.calls[0][0];
    const recFilter = rec.find.mock.calls[0][0];
    const importFilter = imports.find.mock.calls[0][0];
    const rowFilter = rows.find.mock.calls[0][0];

    expect(txFilter.organizationId).toBe(organizationId);
    expect(txFilter.date.$gte).toEqual(
      new Date(Date.UTC(2026, 10, 1)),
    );
    expect(txFilter.date.$lt).toEqual(
      new Date(Date.UTC(2026, 11, 1)),
    );

    expect(recFilter).toEqual({
      organizationId,
      month: '2026-11',
    });

    expect(importFilter).toEqual({
      organizationId,
      month: '2026-11',
    });

    expect(rowFilter).toEqual({
      organizationId,
      importId: { $in: ['IMP-001'] },
    });
  });

  it('preserves the report calculations and response structure', async () => {
    const result = await service.report('2026-11', context as any);

    expect(result.month).toBe('2026-11');

    expect(result.summary).toMatchObject({
      ledgerTransactions: 2,
      missingReceiptCount: 2,
      duplicateCandidateGroups: 1,
      statementImports: 1,
      statementUnmatchedCount: 1,
      statementSuggestedCount: 1,
      reconciliationCount: 1,
      reconciliationNeedsAttention: 1,
      reconciliationUnreviewedCount: 1,
    });

    expect(result.duplicateCandidates).toHaveLength(1);
    expect(result.statementImports[0]).toMatchObject({
      importId: 'IMP-001',
      matched: 1,
      suggested: 1,
      unmatched: 1,
      ignored: 0,
    });

    expect(result.unmatchedStatementRows).toHaveLength(2);
    expect(result.reconciliationExceptions).toHaveLength(1);
    expect(result.dataLimits).toEqual({
      transactionsCapped: false,
      importsCapped: false,
      statementRowsCapped: false,
    });

    expect(result.notes).toContain(
      'Indicators are for human review, not findings of fraud.',
    );
  });

  it('does not query statement rows when there are no imports', async () => {
    imports.find.mockImplementation(() => makeQuery([]));

    const result = await service.report('2026-11', context as any);

    expect(rows.find).not.toHaveBeenCalled();
    expect(result.statementImports).toEqual([]);
    expect(result.unmatchedStatementRows).toEqual([]);
  });

  it('applies the existing query limits', async () => {
    await service.report('2026-11', context as any);

    expect(tx.find.mock.results[0].value.limit).toHaveBeenCalledWith(2000);
    expect(rec.find.mock.results[0].value.limit).toHaveBeenCalledWith(300);
    expect(imports.find.mock.results[0].value.limit).toHaveBeenCalledWith(100);
    expect(rows.find.mock.results[0].value.limit).toHaveBeenCalledWith(5000);
  });
});
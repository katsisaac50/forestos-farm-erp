import { NotFoundException } from '@nestjs/common';
import { StatementMatchingService } from './statement-matching.service';
import { OrganizationContext } from '../organizations/organization-context';

describe('StatementMatchingService tenant isolation', () => {
  const orgA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const orgB = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const ctx = {
    organizationId: orgA,
    userId: '111111111111111111111111',
    roles: ['owner'],
  } as OrganizationContext;

  let imports: any;
  let rows: any;
  let transactions: any;
  let audit: any;
  let uow: any;
  let service: StatementMatchingService;

  const query = (value: any) => {
    const q: any = {
      sort: jest.fn(() => q),
      limit: jest.fn(() => q),
      session: jest.fn(() => q),
      lean: jest.fn().mockResolvedValue(value),
    };
    return q;
  };

  beforeEach(() => {
    imports = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
    };

    rows = {
      find: jest.fn(),
      findOne: jest.fn(),
      insertMany: jest.fn(),
    };

    transactions = {
      find: jest.fn(),
      findOne: jest.fn(),
    };

    audit = {
      recordForTenant: jest.fn().mockResolvedValue(undefined),
    };

    uow = {
      run: jest.fn(async (work: any) => work({ id: 'test-session' })),
    };

    service = new StatementMatchingService(
      imports,
      rows,
      transactions,
      audit,
      uow,
    );
  });

  it('scopes import listing to the resolved organisation', async () => {
    const result = [{ importId: 'import-a' }];
    const q = query(result);
    imports.find.mockReturnValue(q);

    await expect(service.listImports(undefined, ctx)).resolves.toBe(result);

    expect(imports.find).toHaveBeenCalledWith({
      organizationId: orgA,
    });
    expect(q.sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(q.limit).toHaveBeenCalledWith(100);
  });

  it('keeps the month filter inside the tenant-scoped import query', async () => {
    const q = query([]);
    imports.find.mockReturnValue(q);

    await service.listImports('2026-12', ctx);

    expect(imports.find).toHaveBeenCalledWith({
      organizationId: orgA,
      month: '2026-12',
    });
  });

  it('scopes both the import parent and its rows when retrieving an import', async () => {
    const parent = { importId: 'import-a', organizationId: orgA };
    const childRows = [
      { matchStatus: 'Matched' },
      { matchStatus: 'Unmatched' },
    ];

    imports.findOne.mockReturnValue(query(parent));
    const rowQuery = query(childRows);
    rows.find.mockReturnValue(rowQuery);

    const result = await service.getImport('import-a', ctx);

    expect(imports.findOne).toHaveBeenCalledWith({
      organizationId: orgA,
      importId: 'import-a',
    });
    expect(rows.find).toHaveBeenCalledWith({
      organizationId: orgA,
      importId: 'import-a',
    });
    expect(rowQuery.sort).toHaveBeenCalledWith({ rowNumber: 1 });
    expect(result.import).toBe(parent);
    expect(result.rows).toBe(childRows);
    expect(result.summary.total).toBe(2);
    expect(result.summary.matched).toBe(1);
    expect(result.summary.unmatched).toBe(1);
  });

  it('does not query child rows when the import is not owned by the tenant', async () => {
    imports.findOne.mockReturnValue(query(null));

    await expect(
      service.getImport('foreign-import', ctx),
    ).rejects.toThrow(NotFoundException);

    expect(imports.findOne).toHaveBeenCalledWith({
      organizationId: orgA,
      importId: 'foreign-import',
    });
    expect(rows.find).not.toHaveBeenCalled();
  });

  it('checks tenant ownership of the import before looking up candidates', async () => {
    imports.findOne.mockReturnValue(query(null));

    await expect(
      service.candidates('foreign-import', 'row-1', ctx),
    ).rejects.toThrow(NotFoundException);

    expect(imports.findOne).toHaveBeenCalledWith({
      organizationId: orgA,
      importId: 'foreign-import',
    });
    expect(rows.findOne).not.toHaveBeenCalled();
    expect(transactions.find).not.toHaveBeenCalled();
  });

  it('requires the requested row to belong to the tenant and parent import', async () => {
    imports.findOne.mockReturnValue(
      query({ importId: 'import-a', organizationId: orgA }),
    );
    rows.findOne.mockReturnValue(query(null));

    await expect(
      service.candidates('import-a', 'foreign-row', ctx),
    ).rejects.toThrow(NotFoundException);

    expect(rows.findOne).toHaveBeenCalledWith({
      organizationId: orgA,
      _id: 'foreign-row',
      importId: 'import-a',
    });
    expect(transactions.find).not.toHaveBeenCalled();
  });

  it('scopes candidate finance transactions to the same organisation', async () => {
    const date = new Date('2026-12-01T10:30:00.000Z');
    const parent = { importId: 'import-a', organizationId: orgA };
    const row = {
      _id: 'row-1',
      date,
      direction: 'Income',
      amountUgx: 250000,
    };
    const candidates = [{ _id: 'tx-a', organizationId: orgA }];

    imports.findOne.mockReturnValue(query(parent));
    rows.findOne.mockReturnValue(query(row));

    const txQuery = query(candidates);
    transactions.find.mockReturnValue(txQuery);

    await expect(
      service.candidates('import-a', 'row-1', ctx),
    ).resolves.toBe(candidates);

    const filter = transactions.find.mock.calls[0][0];

    expect(filter.organizationId).toBe(orgA);
    expect(filter.direction).toBe('Income');
    expect(filter.amountUgx).toBe(250000);
    expect(filter.date.$gte).toEqual(
      new Date('2026-12-01T00:00:00.000Z'),
    );
    expect(filter.date.$lt).toEqual(
      new Date('2026-12-02T00:00:00.000Z'),
    );
    expect(txQuery.limit).toHaveBeenCalledWith(20);
    expect(filter.organizationId).not.toBe(orgB);
  });
});
import { Test } from '@nestjs/testing';
import { MongooseModule, getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';

import { TrialBalanceService } from './trial-balance.service';
import {
  AccountingPeriod, AccountingPeriodSchema,
  ChartOfAccount, ChartOfAccountSchema,
  JournalEntry, JournalEntrySchema,
  JournalLine, JournalLineSchema,
} from './accounting.schema';
import { JournalSequence, JournalSequenceSchema } from './journal-sequence.schema';
import { OrganizationContext } from '../organizations/organization-context';

describe('TrialBalanceService', () => {
  let mongo: MongoMemoryReplSet;
  let conn: Connection;
  let service: TrialBalanceService;
  let accounts: Model<any>;
  let entries: Model<any>;
  let lines: Model<any>;

  const orgId = new Types.ObjectId().toHexString();
  const ctx = { organizationId: orgId, userId: 't@t', roles: ['owner'] } as OrganizationContext;

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    const mod = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongo.getUri()),
        MongooseModule.forFeature([
          { name: JournalEntry.name, schema: JournalEntrySchema },
          { name: JournalLine.name, schema: JournalLineSchema },
          { name: ChartOfAccount.name, schema: ChartOfAccountSchema },
          { name: AccountingPeriod.name, schema: AccountingPeriodSchema },
          { name: JournalSequence.name, schema: JournalSequenceSchema },
        ]),
      ],
      providers: [TrialBalanceService],
    }).compile();
    service = mod.get(TrialBalanceService);
    conn = mod.get<Connection>(getConnectionToken());
    accounts = mod.get(getModelToken(ChartOfAccount.name));
    entries = mod.get(getModelToken(JournalEntry.name));
    lines = mod.get(getModelToken(JournalLine.name));
  }, 180000);

  afterAll(async () => {
    if (conn) await conn.close();
    if (mongo) await mongo.stop();
  }, 30000);

  beforeEach(async () => {
    await Promise.all([accounts.deleteMany({}), entries.deleteMany({}), lines.deleteMany({})]);
    await accounts.insertMany([
      { organizationId: orgId, code: '1000', name: 'Cash', type: 'asset', normalSide: 'debit', active: true, isSystem: true, isCash: true },
      { organizationId: orgId, code: '2000', name: 'AP', type: 'liability', normalSide: 'credit', active: true, isSystem: true, isCash: false },
    ]);
  });

  const post = async (date: string, linesArr: Array<{ code: string; debit?: number; credit?: number }>) => {
    const [e] = await entries.create([{
      organizationId: orgId,
      journalNumber: `JE-${Math.random().toString(36).slice(2, 10)}`,
      date: new Date(`${date}T12:00:00Z`),
      description: 'x', sourceType: 'Test', sourceId: Math.random().toString(36).slice(2),
      createdBy: 't', posted: true, postedAt: new Date(), postedBy: 't',
    }]);
    const docs = await accounts.find({ organizationId: orgId, code: { $in: linesArr.map((l) => l.code) } }).lean();
    const byCode = new Map((docs as any[]).map((a) => [a.code, a._id]));
    await lines.insertMany(linesArr.map((l) => ({
      organizationId: orgId, journalEntryId: e._id,
      accountId: byCode.get(l.code), accountCode: l.code,
      debit: l.debit ?? 0, credit: l.credit ?? 0,
    })));
  };

  it('returns empty rows when no entries exist', async () => {
    const tb = await service.generate(ctx, new Date('2026-01-01'), new Date('2026-01-31T23:59:59.999Z'));
    expect(tb.rows).toHaveLength(0);
    expect(tb.balanced).toBe(true);
    expect(tb.totals.difference).toBe(0);
  });

  it('computes opening + period correctly', async () => {
    await post('2025-12-15', [{ code: '1000', debit: 300000 }, { code: '2000', credit: 300000 }]);
    await post('2026-01-15', [{ code: '1000', debit: 200000 }, { code: '2000', credit: 200000 }]);
    const tb = await service.generate(ctx, new Date('2026-01-01'), new Date('2026-01-31T23:59:59.999Z'));

    const cash = tb.rows.find((r) => r.accountCode === '1000')!;
    expect(cash.opening).toBe(300000);
    expect(cash.debit).toBe(200000);
    expect(cash.credit).toBe(0);
    expect(cash.closing).toBe(500000);

    const ap = tb.rows.find((r) => r.accountCode === '2000')!;
    expect(ap.opening).toBe(300000);
    expect(ap.debit).toBe(0);
    expect(ap.credit).toBe(200000);
    expect(ap.closing).toBe(500000);
  });

  it('handles a credit balance on a debit-normal account (negative closing)', async () => {
    await post('2026-01-15', [{ code: '1000', credit: 100000 }, { code: '2000', debit: 100000 }]);
    const tb = await service.generate(ctx, new Date('2026-01-01'), new Date('2026-01-31T23:59:59.999Z'));
    const cash = tb.rows.find((r) => r.accountCode === '1000')!;
    expect(cash.closing).toBe(-100000);
  });

  it('ignores entries outside [from, to]', async () => {
    await post('2026-02-15', [{ code: '1000', debit: 100000 }, { code: '2000', credit: 100000 }]);
    const tb = await service.generate(ctx, new Date('2026-01-01'), new Date('2026-01-31T23:59:59.999Z'));
    expect(tb.rows).toHaveLength(0);
  });

  it('supports businessLine filter', async () => {
  const [e] = await entries.create([{
    organizationId: orgId,
    journalNumber: 'JE-X',
    date: new Date('2026-01-15T12:00:00Z'),
    description: 'x',
    sourceType: 'Test',
    sourceId: 'x',
    createdBy: 't',
    posted: true,
    postedAt: new Date(),
    postedBy: 't',
  }]);
  const docs = await accounts.find({ organizationId: orgId }).lean();
  const byCode = new Map((docs as any[]).map((a) => [a.code, a._id]));
  await lines.insertMany([
    {
      organizationId: orgId,
      journalEntryId: e._id,
      accountId: byCode.get('1000'),
      accountCode: '1000',
      debit: 50000,
      credit: 0,
      businessLine: 'apiary',        // ← add this
    },
    {
      organizationId: orgId,
      journalEntryId: e._id,
      accountId: byCode.get('2000'),
      accountCode: '2000',
      debit: 0,
      credit: 50000,
      businessLine: 'apiary',        // ← add this
    },
    {
      organizationId: orgId,
      journalEntryId: e._id,
      accountId: byCode.get('1000'),
      accountCode: '1000',
      debit: 30000,
      credit: 0,
      businessLine: 'nursery',
    },
    {
      organizationId: orgId,
      journalEntryId: e._id,
      accountId: byCode.get('2000'),
      accountCode: '2000',
      debit: 0,
      credit: 30000,
      businessLine: 'nursery',
    },
  ]);
  const tb = await service.generate(
    ctx,
    new Date('2026-01-01'),
    new Date('2026-01-31T23:59:59.999Z'),
    'apiary',
  );
  expect(tb.rows).toHaveLength(2);
  expect(tb.rows.find((row) => row.accountCode === '1000')?.debit).toBe(50000);
  expect(tb.rows.find((row) => row.accountCode === '2000')?.credit).toBe(50000);

  const tb2 = await service.generate(
    ctx,
    new Date('2026-01-01'),
    new Date('2026-01-31T23:59:59.999Z'),
    'nursery',
  );
  expect(tb2.rows).toHaveLength(2);
  expect(tb2.rows.find((row) => row.accountCode === '1000')?.debit).toBe(30000);
  expect(tb2.rows.find((row) => row.accountCode === '2000')?.credit).toBe(30000);
});
});
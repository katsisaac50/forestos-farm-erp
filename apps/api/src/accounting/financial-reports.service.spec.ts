import { Test } from '@nestjs/testing';
import { MongooseModule, getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';

import { FinancialReportsService } from './financial-reports.service';
import { TrialBalanceService } from './trial-balance.service';
import {
  AccountingPeriod, AccountingPeriodSchema,
  ChartOfAccount, ChartOfAccountSchema,
  JournalEntry, JournalEntrySchema,
  JournalLine, JournalLineSchema,
} from './accounting.schema';
import { JournalSequence, JournalSequenceSchema } from './journal-sequence.schema';
import { OrganizationContext } from '../organizations/organization-context';

describe('FinancialReportsService', () => {
  let mongo: MongoMemoryReplSet;
  let conn: Connection;
  let service: FinancialReportsService;
  let tb: TrialBalanceService;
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
      providers: [TrialBalanceService, FinancialReportsService],
    }).compile();
    service = mod.get(FinancialReportsService);
    tb = mod.get(TrialBalanceService);
    conn = mod.get<Connection>(getConnectionToken());
    accounts = mod.get(getModelToken(ChartOfAccount.name));
    entries = mod.get(getModelToken(JournalEntry.name));
    lines = mod.get(getModelToken(JournalLine.name));
  }, 180000);

  afterAll(async () => { if (conn) await conn.close(); if (mongo) await mongo.stop(); }, 30000);

  beforeEach(async () => {
    await Promise.all([accounts.deleteMany({}), entries.deleteMany({}), lines.deleteMany({})]);
    await accounts.insertMany([
      { organizationId: orgId, code: '1000', name: 'Cash', type: 'asset', normalSide: 'debit', active: true, isSystem: true, isCash: true },
      { organizationId: orgId, code: '1310', name: 'Bee Colonies', type: 'asset', normalSide: 'debit', active: true, isSystem: true, isCash: false },
      { organizationId: orgId, code: '2000', name: 'AP', type: 'liability', normalSide: 'credit', active: true, isSystem: true, isCash: false },
      { organizationId: orgId, code: '3110', name: 'Reval Surplus', type: 'equity', normalSide: 'credit', active: true, isSystem: true, isCash: false },
      { organizationId: orgId, code: '4010', name: 'Honey Sales', type: 'revenue', normalSide: 'credit', active: true, isSystem: true, isCash: false },
      { organizationId: orgId, code: '6120', name: 'BA Loss', type: 'expense', normalSide: 'debit', active: true, isSystem: true, isCash: false },
    ]);
  });

  const post = async (date: string, linesArr: Array<{ code: string; debit?: number; credit?: number }>) => {
    const [e] = await entries.create([{
      organizationId: orgId, journalNumber: `JE-${Math.random().toString(36).slice(2, 10)}`,
      date: new Date(`${date}T12:00:00Z`), description: 'x',
      sourceType: 'T', sourceId: Math.random().toString(36).slice(2),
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

  it('balance-sheet assetsTotal equals the sum of asset closing in the TB', async () => {
    await post('2026-01-15', [
      { code: '1000', debit: 500000 },
      { code: '2000', credit: 500000 },
    ]);
    await post('2026-01-20', [
      { code: '1000', credit: 200000 },       // cash spent
      { code: '1310', debit: 200000 },        // on hives
    ]);
    const asOf = new Date('2026-01-31T23:59:59.999Z');
    const bs = await service.balanceSheet(ctx, asOf);
    const tbReport = await tb.generate(ctx, undefined, asOf);
    const tbAssetSum = tbReport.rows
      .filter((r) => r.accountType === 'asset')
      .reduce((s, r) => s + r.closing, 0);
    expect(bs.assetsTotal).toBe(tbAssetSum);
    expect(bs.balanced).toBe(true);
  });

  it('profit-and-loss netIncome matches revenue − cogs − expenses', async () => {
    await post('2026-01-15', [
      { code: '1000', debit: 800000 },
      { code: '4010', credit: 800000 },   // honey sale
    ]);
    const pnl = await service.profitAndLoss(
      ctx,
      new Date('2026-01-01'),
      new Date('2026-01-31T23:59:59.999Z'),
    );
    expect(pnl.revenueTotal).toBe(800000);
    expect(pnl.netIncome).toBe(800000);
  });

  it('cash-flow opening/closing use isCash accounts only', async () => {
    await post('2025-12-20', [
      { code: '1000', debit: 1000000 },
      { code: '2000', credit: 1000000 },
    ]);
    await post('2026-01-10', [
      { code: '1000', credit: 300000 },
      { code: '1310', debit: 300000 },
    ]);
    const cf = await service.cashFlow(
      ctx,
      new Date('2026-01-01'),
      new Date('2026-01-31T23:59:59.999Z'),
    );
    expect(cf.openingCash).toBe(1000000);
    expect(cf.closingCash).toBe(700000);
    expect(cf.netChange).toBe(-300000);
    expect(cf.outflows).toHaveLength(1);
    expect(cf.outflows[0].amount).toBe(300000);
  });
});
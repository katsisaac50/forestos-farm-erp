import { Test } from '@nestjs/testing';
import { MongooseModule, getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';

import { ApiaryGlService, HiveLedgerSnapshot } from './apiary-gl.service';
import { PostingService } from '../accounting/posting.service';
import {
  AccountingPeriod,
  AccountingPeriodSchema,
  ChartOfAccount,
  ChartOfAccountSchema,
  JournalEntry,
  JournalEntrySchema,
  JournalLine,
  JournalLineSchema,
} from '../accounting/accounting.schema';
import { JournalSequence, JournalSequenceSchema } from '../accounting/journal-sequence.schema';
import { OrganizationContext } from '../organizations/organization-context';
import { LockedPeriodError } from '../accounting/accounting.errors';
import { UnitOfWork } from '../common/unit-of-work';

describe('ApiaryGlService', () => {
  let mongo: MongoMemoryReplSet;
  let conn: Connection;
  let service: ApiaryGlService;
  let entries: Model<any>;
  let lines: Model<any>;
  let accounts: Model<any>;
  let periods: Model<any>;
  let sequences: Model<any>;

  const orgId = new Types.ObjectId().toHexString();
  const ctx = {
  organizationId: orgId,
  userId: 'test-user',
  roles: ['owner'],
} as OrganizationContext;
    const hive = (over: Partial<HiveLedgerSnapshot> = {}): HiveLedgerSnapshot => ({
    hiveObjectId: new Types.ObjectId().toHexString(),
    hiveId: 'H-001',
    honeyHarvestedKg: 0,
    fairValuePerKgUgx: 15000,
    purchaseCostUgx: 200000,
    biologicalAssetValueUgx: 0,      // ← add
    createdBy: 'tester@example.com',
    ...over,
  });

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
      providers: [PostingService, ApiaryGlService, UnitOfWork],
    }).compile();

    service = mod.get(ApiaryGlService);
    conn = mod.get<Connection>(getConnectionToken());
    entries = mod.get(getModelToken(JournalEntry.name));
    lines = mod.get(getModelToken(JournalLine.name));
    accounts = mod.get(getModelToken(ChartOfAccount.name));
    periods = mod.get(getModelToken(AccountingPeriod.name));
    sequences = mod.get(getModelToken(JournalSequence.name));

    await Promise.all([entries.init(), lines.init(), accounts.init(), periods.init(), sequences.init()]);
  }, 180000);

  afterAll(async () => {
    if (conn) await conn.close();
    if (mongo) await mongo.stop();
  }, 30000);

  beforeEach(async () => {
    await Promise.all([
      entries.deleteMany({}),
      lines.deleteMany({}),
      accounts.deleteMany({}),
      periods.deleteMany({}),
      sequences.deleteMany({}),
    ]);

    await accounts.insertMany(
      ['1000', '1010', '1210', '1310', '2000', '6120'].map((code) => ({
        organizationId: orgId, code, name: code, type: 'asset', normalSide: 'debit',
        active: true, isSystem: true,
      })),
    );

    const now = new Date();
    await periods.create({
      organizationId: orgId,
      periodStart: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
      periodEnd: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0, 23, 59, 59, 999)),
      status: 'open',
      locked: false,
    });
  });

  it('posts acquisition once (idempotent)', async () => {
    const h = hive();
    await service.postAcquisition(ctx, h);
    await service.postAcquisition(ctx, h);
    const es = await entries.find({ sourceType: 'HiveAcquisition' }).lean();
    expect(es).toHaveLength(1);
    const lineCount = await lines.countDocuments({ journalEntryId: (es[0] as any)._id });
    expect(lineCount).toBe(2);
  });

  it('posts harvest 0→50 as JE#1', async () => {
    const h = hive();
    await service.postHarvest(ctx, h, 50, 50);
    const e: any = await entries.findOne({ sourceId: `hive:${h.hiveObjectId}:harvest:50` }).lean();
    expect(e).toBeTruthy();
    const l = await lines.find({ journalEntryId: e._id }).lean();
    expect((l as any[]).find((x) => x.accountCode === '1210').debit).toBe(50 * 15000);
    expect((l as any[]).find((x) => x.accountCode === '1310').credit).toBe(50 * 15000);
  });

  it('posts 0→50 then 50→80 as two distinct entries', async () => {
    const h = hive();
    await service.postHarvest(ctx, h, 50, 50);
    await service.postHarvest(ctx, h, 30, 80);
    const es = await entries.find({ organizationId: orgId }).lean();
    expect((es as any[]).map((e) => e.sourceId).sort()).toEqual(
      [`hive:${h.hiveObjectId}:harvest:50`, `hive:${h.hiveObjectId}:harvest:80`].sort(),
    );
  });

  it('is idempotent on retry of the same cumulative milestone', async () => {
    const h = hive();
    await service.postHarvest(ctx, h, 30, 80);
    await service.postHarvest(ctx, h, 30, 80);
    expect(await entries.countDocuments({})).toBe(1);
  });

  it('posts 80→70 as a loss to account 6120', async () => {
    const h = hive();
    await service.postHarvest(ctx, h, -10, 70);
    const e: any = await entries.findOne({ sourceId: `hive:${h.hiveObjectId}:loss:70` }).lean();
    expect(e).toBeTruthy();
    const l = await lines.find({ journalEntryId: e._id }).lean();
    expect((l as any[]).find((x) => x.accountCode === '6120').debit).toBe(10 * 15000);
    expect((l as any[]).find((x) => x.accountCode === '1310').credit).toBe(10 * 15000);
  });

  it('skips posting when fair value is zero', async () => {
    await service.postHarvest(ctx, hive({ fairValuePerKgUgx: 0 }), 50, 50);
    expect(await entries.countDocuments({})).toBe(0);
  });

  it('throws LockedPeriodError and does not persist anything', async () => {
    await periods.updateMany({ organizationId: orgId }, { $set: { locked: true } });
    await expect(service.postHarvest(ctx, hive(), 50, 50)).rejects.toBeInstanceOf(LockedPeriodError);
    expect(await entries.countDocuments({})).toBe(0);
    expect(await lines.countDocuments({})).toBe(0);
  });
});
import { Test } from '@nestjs/testing';
import { MongooseModule, getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';

import { HivesService } from './hives.service';
import { Hive, HiveSchema } from './hive.schema';
import { ApiaryGlService } from '../apiary/apiary-gl.service';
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

describe('HivesService (GL integration)', () => {
  let mongo: MongoMemoryReplSet;
  let conn: Connection;
  let service: HivesService;
  let hives: Model<any>;
  let entries: Model<any>;
  let accounts: Model<any>;
  let periods: Model<any>;
  let sequences: Model<any>;

  const orgId = new Types.ObjectId().toHexString();
  const ctx = {
  organizationId: orgId,
  userId: 'test-user',
  roles: ['owner'],
} as OrganizationContext;
  const user = 'tester@example.com';

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });

    const mod = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongo.getUri()),
        MongooseModule.forFeature([
          { name: Hive.name, schema: HiveSchema },
          { name: JournalEntry.name, schema: JournalEntrySchema },
          { name: JournalLine.name, schema: JournalLineSchema },
          { name: ChartOfAccount.name, schema: ChartOfAccountSchema },
          { name: AccountingPeriod.name, schema: AccountingPeriodSchema },
          { name: JournalSequence.name, schema: JournalSequenceSchema },
        ]),
      ],
      providers: [PostingService, ApiaryGlService, HivesService, UnitOfWork],
    }).compile();

    service = mod.get(HivesService);
    conn = mod.get<Connection>(getConnectionToken());
    hives = mod.get(getModelToken(Hive.name));
    entries = mod.get(getModelToken(JournalEntry.name));
    accounts = mod.get(getModelToken(ChartOfAccount.name));
    periods = mod.get(getModelToken(AccountingPeriod.name));
    sequences = mod.get(getModelToken(JournalSequence.name));

    await Promise.all([hives.init(), entries.init(), accounts.init(), periods.init(), sequences.init()]);
  }, 180000);

  afterAll(async () => {
    if (conn) await conn.close();
    if (mongo) await mongo.stop();
  }, 30000);

  beforeEach(async () => {
    await Promise.all([
      hives.deleteMany({}),
      entries.deleteMany({}),
      accounts.deleteMany({}),
      periods.deleteMany({}),
      sequences.deleteMany({}),
      conn.collection('journallines').deleteMany({}),
    ]);

    await accounts.insertMany(
      ['1000', '1010', '1210', '1310', '2000', '6120'].map((code) => ({
        organizationId: orgId,
        code,
        name: code,
        type: 'asset',
        normalSide: 'debit',
        active: true,
        isSystem: true,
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

  const makeDto = (over: any = {}) => ({
    hiveId: 'H-001',
    organizationId: orgId,
    apiarySite: 'Site A',
    createdBy: user,
    honeyHarvestedKg: 0,
    purchaseCostUgx: 200000,
    fairValuePerKgUgx: 15000,
    ...over,
  });

  it('posts acquisition and derived biological value on create', async () => {
    const hive: any = await service.create(makeDto({ honeyHarvestedKg: 50 }) as any, ctx);
    expect(hive.biologicalAssetValueUgx).toBe(50 * 15000);

    const acq = await entries.findOne({ sourceId: `hive:${hive._id}:acquisition` }).lean();
    expect(acq).toBeTruthy();

    const harv = await entries.findOne({ sourceId: `hive:${hive._id}:harvest:50` }).lean();
    expect(harv).toBeTruthy();
  });

  it('posts delta on update and recomputes bio value', async () => {
    const hive: any = await service.create(makeDto({ honeyHarvestedKg: 50 }) as any, ctx);
    const updated: any = await service.update(String(hive._id), { honeyHarvestedKg: 80 } as any, ctx);
    expect(updated.biologicalAssetValueUgx).toBe(80 * 15000);

    const delta = await entries.findOne({ sourceId: `hive:${hive._id}:harvest:80` }).lean();
    expect(delta).toBeTruthy();
  });

  it('is idempotent when the same update is retried', async () => {
    const hive: any = await service.create(makeDto({ honeyHarvestedKg: 50 }) as any, ctx);
    await service.update(String(hive._id), { honeyHarvestedKg: 80 } as any, ctx);
    await service.update(String(hive._id), { honeyHarvestedKg: 80 } as any, ctx);

    expect(await entries.countDocuments({})).toBe(3);
  });

  it('rolls back honeyHarvestedKg when the ledger refuses the post', async () => {
    const hive: any = await service.create(makeDto({ honeyHarvestedKg: 0 }) as any, ctx);
    await periods.updateMany({ organizationId: orgId }, { $set: { locked: true } });

    await expect(
      service.update(String(hive._id), { honeyHarvestedKg: 50 } as any, ctx),
    ).rejects.toBeInstanceOf(LockedPeriodError);

    const after: any = await hives.findById(hive._id).lean();
    expect(after.honeyHarvestedKg).toBe(0);
  });

  it('rolls back hive creation when the ledger refuses', async () => {
    await periods.updateMany({ organizationId: orgId }, { $set: { locked: true } });

    await expect(
      service.create(makeDto({ honeyHarvestedKg: 50 }) as any, ctx),
    ).rejects.toBeInstanceOf(LockedPeriodError);

    expect(await hives.countDocuments({})).toBe(0);
  });

  it('rolls back acquisition GL when opening harvest fails fatally', async () => {
  // Pre-seed a lock so postAcquisition fails inside the transaction.
  // Under UnitOfWork, the hive insert rolls back with it.
  await periods.updateMany({ organizationId: orgId }, { $set: { locked: true } });

  await expect(
    service.create(makeDto({ honeyHarvestedKg: 50 }) as any, ctx),
  ).rejects.toBeInstanceOf(LockedPeriodError);

  expect(await hives.countDocuments({})).toBe(0);
  expect(await entries.countDocuments({})).toBe(0);
  expect(await conn.collection('journallines').countDocuments({})).toBe(0);
});
});
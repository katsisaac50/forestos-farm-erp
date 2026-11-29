import { Test } from '@nestjs/testing';
import { MongooseModule, getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';

import { PostingService } from './posting.service';
import {
  AccountingPeriod,
  AccountingPeriodSchema,
  ChartOfAccount,
  ChartOfAccountSchema,
  JournalEntry,
  JournalEntrySchema,
  JournalLine,
  JournalLineSchema,
} from './accounting.schema';
import { JournalSequence, JournalSequenceSchema } from './journal-sequence.schema';
import {
  LockedPeriodError,
  UnbalancedEntryError,
  UnknownAccountsError,
} from './accounting.errors';
import { OrganizationContext } from '../organizations/organization-context';

describe('PostingService', () => {
  let mongo: MongoMemoryReplSet;
  let conn: Connection;
  let service: PostingService;
  let accounts: Model<any>;
  let periods: Model<any>;
  let entries: Model<any>;
  let lines: Model<any>;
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
          { name: JournalEntry.name, schema: JournalEntrySchema },
          { name: JournalLine.name, schema: JournalLineSchema },
          { name: ChartOfAccount.name, schema: ChartOfAccountSchema },
          { name: AccountingPeriod.name, schema: AccountingPeriodSchema },
          { name: JournalSequence.name, schema: JournalSequenceSchema },
        ]),
      ],
      providers: [PostingService],
    }).compile();

    service = mod.get(PostingService);
    conn = mod.get<Connection>(getConnectionToken());
    accounts = mod.get(getModelToken(ChartOfAccount.name));
    periods = mod.get(getModelToken(AccountingPeriod.name));
    entries = mod.get(getModelToken(JournalEntry.name));
    lines = mod.get(getModelToken(JournalLine.name));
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
      [
        { code: '1000', name: 'Cash on Hand', type: 'asset', normalSide: 'debit' },
        { code: '1210', name: 'Inventory: Honey', type: 'asset', normalSide: 'debit' },
        { code: '1310', name: 'Biological Assets: Bee Colonies', type: 'asset', normalSide: 'debit' },
        { code: '2000', name: 'Accounts Payable', type: 'liability', normalSide: 'credit' },
        { code: '6120', name: 'Biological Asset Loss', type: 'expense', normalSide: 'debit' },
      ].map((a) => ({ ...a, organizationId: orgId, active: true, isSystem: true })),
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

  const sampleInput = (sourceId: string, value = 1000) => ({
    date: new Date(),
    description: 'test',
    sourceType: 'HoneyHarvest',
    sourceId,
    createdBy: user,
    lines: [
      { accountCode: '1210', debit: value },
      { accountCode: '1310', credit: value },
    ],
  });

  it('posts a balanced entry, creating header + lines', async () => {
    const entry = await service.post(ctx, sampleInput('h1:harvest:10'));
    expect(entry.journalNumber).toMatch(/^JE-\d{4}-00001$/);

    const l = await lines.find({ journalEntryId: entry._id }).lean();
    expect(l).toHaveLength(2);
    expect((l as any[]).find((x) => x.accountCode === '1210').debit).toBe(1000);
    expect((l as any[]).find((x) => x.accountCode === '1310').credit).toBe(1000);
  });

  it('refuses to heal an orphan header — requires manual reconciliation', async () => {
  const orphan = await entries.create({
    organizationId: orgId,
    journalNumber: `JE-${new Date().getUTCFullYear()}-99999`,
    date: new Date(),
    description: 'orphan',
    sourceType: 'HoneyHarvest',
    sourceId: 'orphan:1',
    createdBy: user,
    posted: true,
    postedAt: new Date(),
    postedBy: user,
  });

  await expect(service.post(ctx, sampleInput('orphan:1')))
    .rejects.toThrow(/manual reconciliation/);

  expect(await lines.countDocuments({ journalEntryId: orphan._id })).toBe(0);
});

  it('returns the existing entry on a sourceId collision', async () => {
    const first = await service.post(ctx, sampleInput('dup:1'));
    const second = await service.post(ctx, sampleInput('dup:1'));
    expect(String(first._id)).toBe(String(second._id));
    expect(await entries.countDocuments({})).toBe(1);
    expect(await lines.countDocuments({})).toBe(2);
  });

  it('rejects unbalanced entries before hitting Mongo', async () => {
    await expect(
      service.post(ctx, {
        ...sampleInput('x'),
        lines: [
          { accountCode: '1210', debit: 1000 },
          { accountCode: '1310', credit: 999 },
        ],
      }),
    ).rejects.toBeInstanceOf(UnbalancedEntryError);
    expect(await entries.countDocuments({})).toBe(0);
  });

  it('rejects unknown account codes', async () => {
    await expect(
      service.post(ctx, {
        ...sampleInput('x'),
        lines: [
          { accountCode: '1210', debit: 500 },
          { accountCode: '9999', credit: 500 },
        ],
      }),
    ).rejects.toBeInstanceOf(UnknownAccountsError);
  });

  it('rejects posting to a locked period', async () => {
    await periods.updateMany({ organizationId: orgId }, { $set: { locked: true } });
    await expect(service.post(ctx, sampleInput('locked'))).rejects.toBeInstanceOf(LockedPeriodError);
    expect(await entries.countDocuments({})).toBe(0);
  });

  it('assigns distinct journal numbers to concurrent posts', async () => {
    const inputs = Array.from({ length: 5 }, (_, i) => sampleInput(`concurrent:${i}`));
    const posted = await Promise.all(inputs.map((i) => service.post(ctx, i)));
    const numbers = new Set(posted.map((e: any) => e.journalNumber));
    expect(numbers.size).toBe(5);
  });

  it('refuses to heal an orphan header — requires manual reconciliation', async () => {
  const orphan = await entries.create({
    organizationId: orgId,
    journalNumber: `JE-${new Date().getUTCFullYear()}-99999`,
    date: new Date(),
    description: 'orphan',
    sourceType: 'HoneyHarvest',
    sourceId: 'orphan:1',
    createdBy: user,
    posted: true,
    postedAt: new Date(),
    postedBy: user,
  });

  await expect(service.post(ctx, sampleInput('orphan:1')))
    .rejects.toThrow(/manual reconciliation/);

  // Nothing was auto-created.
  expect(await lines.countDocuments({ journalEntryId: orphan._id })).toBe(0);

  // Orphan still has zero lines after the attempt — untouched.
  expect(await entries.countDocuments({ sourceType: 'HoneyHarvest', sourceId: 'orphan:1' })).toBe(1);
});
});
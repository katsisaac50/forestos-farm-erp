import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MongooseModule, getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';
import { PostingService } from './posting.service';
import { PeriodsService } from './periods.service';
import { TrialBalanceService } from './trial-balance.service';
import {
  AccountingPeriod, AccountingPeriodSchema,
  ChartOfAccount, ChartOfAccountSchema,
  JournalEntry, JournalEntrySchema,
  JournalLine, JournalLineSchema,
} from './accounting.schema';
import { JournalSequence, JournalSequenceSchema } from './journal-sequence.schema';
import { OrganizationContext } from '../organizations/organization-context';

describe('PeriodsService', () => {
  let mongo: MongoMemoryReplSet;
  let conn: Connection;
  let service: PeriodsService;
  let periods: Model<any>;
  let accounts: Model<any>;
  let entries: Model<any>;
  let lines: Model<any>;
  let postingService: PostingService;

  const orgId = new Types.ObjectId().toHexString();
  const ctx = { organizationId: orgId, userId: 't@t', roles: ['owner'] } as OrganizationContext;

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    const mod = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongo.getUri()),
        MongooseModule.forFeature([
          { name: AccountingPeriod.name, schema: AccountingPeriodSchema },
          { name: ChartOfAccount.name, schema: ChartOfAccountSchema },
          { name: JournalEntry.name, schema: JournalEntrySchema },
          { name: JournalLine.name, schema: JournalLineSchema },
          { name: JournalSequence.name, schema: JournalSequenceSchema },
        ]),
      ],
      providers: [TrialBalanceService, PeriodsService, PostingService],
    }).compile();
    service = mod.get(PeriodsService);
    postingService = mod.get(PostingService);
    conn = mod.get<Connection>(getConnectionToken());
    periods = mod.get(getModelToken(AccountingPeriod.name));
    accounts = mod.get(getModelToken(ChartOfAccount.name));
    entries = mod.get(getModelToken(JournalEntry.name));
    lines = mod.get(getModelToken(JournalLine.name));
  }, 180000);

  afterAll(async () => { if (conn) await conn.close(); if (mongo) await mongo.stop(); }, 30000);

  beforeEach(async () => {
    await Promise.all([
      periods.deleteMany({}), accounts.deleteMany({}), entries.deleteMany({}), lines.deleteMany({}),
    ]);
    await accounts.insertMany([
      { organizationId: orgId, code: '1000', name: 'Cash', type: 'asset', normalSide: 'debit', active: true, isSystem: true, isCash: true },
      { organizationId: orgId, code: '2000', name: 'AP', type: 'liability', normalSide: 'credit', active: true, isSystem: true, isCash: false },
    ]);
  });

  it('locks a period with balanced entries and no unposted', async () => {
    const [e] = await entries.create([{
      organizationId: orgId, journalNumber: 'JE-1', date: new Date('2026-01-15T12:00:00Z'),
      description: 'x', sourceType: 'T', sourceId: 'x', createdBy: 't', posted: true, postedAt: new Date(), postedBy: 't',
    }]);
    const docs = await accounts.find({ organizationId: orgId }).lean();
    const byCode = new Map((docs as any[]).map((a) => [a.code, a._id]));
    await lines.insertMany([
      { organizationId: orgId, journalEntryId: e._id, accountId: byCode.get('1000'), accountCode: '1000', debit: 500, credit: 0 },
      { organizationId: orgId, journalEntryId: e._id, accountId: byCode.get('2000'), accountCode: '2000', debit: 0, credit: 500 },
    ]);

    const p = await service.lockPeriod(ctx, 2026, 1, 'owner@test');
    expect(p.locked).toBe(true);
    expect(p.status).toBe('closed');
  });

  it('rejects lock when unposted entries exist', async () => {
    await entries.create([{
      organizationId: orgId, journalNumber: 'JE-1', date: new Date('2026-01-15T12:00:00Z'),
      description: 'x', sourceType: 'T', sourceId: 'x', createdBy: 't', posted: false,
    }]);
    await expect(service.lockPeriod(ctx, 2026, 1, 'owner@test')).rejects.toBeInstanceOf(BadRequestException);
    // Nothing was locked
    expect(await periods.countDocuments({ locked: true })).toBe(0);
  });

  it('reopen preserves lock audit trail and requires 10+ char reason', async () => {
    await service.lockPeriod(ctx, 2026, 1, 'owner@test');
    const p: any = await periods.findOne({ organizationId: orgId }).lean();
    expect(p.locked).toBe(true);
    expect(p.lockedAt).toBeTruthy();

    await expect(service.reopenPeriod(ctx, String(p._id), 'short', 'owner@test'))
      .rejects.toBeInstanceOf(BadRequestException);

    const reopened = await service.reopenPeriod(
      ctx,
      String(p._id),
      'Auditor needs amendment',
      'owner@test',
    );
    expect(reopened.locked).toBe(false);
    expect(reopened.status).toBe('open');
    expect(reopened.reopenReason).toContain('Auditor needs amendment');

    const after: any = await periods.findById(p._id).lean();
    expect(after.lockedAt).toBeTruthy();
  });

  it('coordinates concurrent journal posting and period locking', async () => {
  const start = new Date(Date.UTC(2026, 0, 1));
  const end = new Date(Date.UTC(2026, 0, 31, 23, 59, 59, 999));

  // Ensure both operations coordinate against the same existing period.
  await periods.create({
    organizationId: orgId,
    periodStart: start,
    periodEnd: end,
    status: 'open',
    locked: false,
  });

  const postPromise = postingService.post(ctx, {
    date: new Date('2026-01-15T12:00:00.000Z'),
    description: 'Concurrent period-lock integration test',
    sourceType: 'HoneyHarvest',
    sourceId: 'concurrent-period-lock-test',
    createdBy: 'owner@test',
    lines: [
      { accountCode: '1000', debit: 500 },
      { accountCode: '2000', credit: 500 },
    ],
  });

  const lockPromise = service.lockPeriod(
    ctx,
    2026,
    1,
    'owner@test',
  );

  const [postResult, lockResult] = await Promise.allSettled([
    postPromise,
    lockPromise,
  ]);

  const finalPeriod: any = await periods.findOne({
    organizationId: orgId,
    periodStart: start,
    periodEnd: end,
  }).lean();

  const postedEntries = await entries.find({
    organizationId: orgId,
    date: { $gte: start, $lte: end },
    posted: true,
  }).lean();

  expect(finalPeriod).toBeTruthy();

  if (lockResult.status === 'fulfilled') {
    // A committed lock must remain closed.
    expect(finalPeriod.locked).toBe(true);
    expect(finalPeriod.status).toBe('closed');

    if (postResult.status === 'fulfilled') {
      // Posting won first: the lock must include that journal.
      expect(postedEntries).toHaveLength(1);
    } else {
      // Lock won first: posting must not have entered the period.
      expect(postedEntries).toHaveLength(0);
    }
  } else {
    // If locking did not commit, the period must remain open.
    expect(finalPeriod.locked).toBe(false);
    expect(finalPeriod.status).toBe('open');

    // With no other validation failures, posting should complete.
    expect(postResult.status).toBe('fulfilled');
    expect(postedEntries).toHaveLength(1);
  }
});

});
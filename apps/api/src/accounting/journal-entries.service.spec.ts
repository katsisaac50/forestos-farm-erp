import { Test } from '@nestjs/testing';
import {
  MongooseModule,
  getModelToken,
} from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Model, Types } from 'mongoose';

import { JournalEntriesService } from './journal-entries.service';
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
import {
  JournalSequence,
  JournalSequenceSchema,
} from './journal-sequence.schema';
import { OrganizationContext } from '../organizations/organization-context';

describe('JournalEntriesService reversal transactions', () => {
  let mongo: MongoMemoryReplSet;
  let moduleRef: any;

  let service: JournalEntriesService;
  let posting: PostingService;

  let entries: Model<any>;
  let lines: Model<any>;
  let accounts: Model<any>;
  let periods: Model<any>;
  let sequences: Model<any>;

  const orgId = new Types.ObjectId().toHexString();
  const otherOrgId = new Types.ObjectId().toHexString();

  const user = 'accounting-test@example.com';

  const ctx = {
    organizationId: orgId,
    userId: 'accounting-test-user',
    roles: ['owner'],
  } as OrganizationContext;

  const otherCtx = {
    organizationId: otherOrgId,
    userId: 'other-test-user',
    roles: ['owner'],
  } as OrganizationContext;

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
    });

    moduleRef = await Test.createTestingModule({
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
      providers: [
        PostingService,
        JournalEntriesService,
      ],
    }).compile();

    service = moduleRef.get(JournalEntriesService);
    posting = moduleRef.get(PostingService);


    entries = moduleRef.get(getModelToken(JournalEntry.name));
    lines = moduleRef.get(getModelToken(JournalLine.name));
    accounts = moduleRef.get(getModelToken(ChartOfAccount.name));
    periods = moduleRef.get(getModelToken(AccountingPeriod.name));
    sequences = moduleRef.get(getModelToken(JournalSequence.name));

    await Promise.all([
      entries.init(),
      lines.init(),
      accounts.init(),
      periods.init(),
      sequences.init(),
    ]);
  }, 180000);

  afterAll(async () => {
    if (moduleRef) {
      await moduleRef.close();
    }

    if (mongo) {
      await mongo.stop();
    }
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
        {
          code: '1210',
          name: 'Inventory: Honey',
          type: 'asset',
          normalSide: 'debit',
        },
        {
          code: '1310',
          name: 'Biological Assets: Bee Colonies',
          type: 'asset',
          normalSide: 'debit',
        },
      ].map((account) => ({
        ...account,
        organizationId: orgId,
        active: true,
        isSystem: true,
      })),
    );

    const now = new Date();

    await periods.create({
      organizationId: orgId,
      periodStart: new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
      ),
      periodEnd: new Date(
        Date.UTC(
          now.getUTCFullYear(),
          now.getUTCMonth() + 1,
          0,
          23,
          59,
          59,
          999,
        ),
      ),
      status: 'open',
      locked: false,
    });
  });

  async function createOriginalEntry() {
    return posting.post(ctx, {
      date: new Date(),
      description: 'Original accounting transaction',
      sourceType: 'HoneyHarvest',
      sourceId: `test-original:${new Types.ObjectId()}`,
      createdBy: user,
      lines: [
        { accountCode: '1210', debit: 1000 },
        { accountCode: '1310', credit: 1000 },
      ],
    });
  }

  it('creates a reversal with debit and credit correctly swapped', async () => {
    const original = await createOriginalEntry();

    const reversal = await service.reverse(
      ctx,
      String(original._id),
      'Correction of original accounting transaction',
      user,
    );

    expect(reversal.reversalOf).toBe(original.journalNumber);

    const originalAfter: any = await entries.findById(original._id).lean();

    expect(originalAfter.reversedBy).toBe(reversal.journalNumber);

    const reversalLines = await lines
      .find({ organizationId: orgId, journalEntryId: new Types.ObjectId(reversal._id) })
      .lean();

    expect(reversalLines).toHaveLength(2);

    const inventoryLine: any = reversalLines.find(
      (line) => line.accountCode === '1210',
    );

    const biologicalAssetLine: any = reversalLines.find(
      (line) => line.accountCode === '1310',
    );

    expect(inventoryLine.debit).toBe(0);
    expect(inventoryLine.credit).toBe(1000);

    expect(biologicalAssetLine.debit).toBe(1000);
    expect(biologicalAssetLine.credit).toBe(0);

    expect(
      await entries.countDocuments({
        organizationId: orgId,
        sourceType: 'ManualJournal',
        sourceId: `journal-reversal:${original._id}`,
      }),
    ).toBe(1);
  });

  it('rejects a second reversal of an already reversed entry', async () => {
    const original = await createOriginalEntry();

    await service.reverse(
      ctx,
      String(original._id),
      'First valid reversal request',
      user,
    );

    await expect(
      service.reverse(
        ctx,
        String(original._id),
        'Second reversal must be rejected',
        user,
      ),
    ).rejects.toThrow(/already reversed/);

    expect(
      await entries.countDocuments({
        organizationId: orgId,
        sourceId: `journal-reversal:${original._id}`,
      }),
    ).toBe(1);
  });

  it('rejects reversal of a voided entry', async () => {
    const original = await createOriginalEntry();

    await entries.updateOne(
      { _id: original._id, organizationId: orgId },
      { $set: { voided: true } },
    );

    await expect(
      service.reverse(
        ctx,
        String(original._id),
        'Attempt to reverse a voided journal',
        user,
      ),
    ).rejects.toThrow(/voided/);
  });

  it('rejects reversal of an unposted entry', async () => {
    const original = await createOriginalEntry();

    await entries.updateOne(
      { _id: original._id, organizationId: orgId },
      { $set: { posted: false } },
    );

    await expect(
      service.reverse(
        ctx,
        String(original._id),
        'Attempt to reverse an unposted journal',
        user,
      ),
    ).rejects.toThrow(/unposted/);
  });

  it('does not expose another organization journal for reversal', async () => {
    const original = await createOriginalEntry();

    await expect(
      service.reverse(
        otherCtx,
        String(original._id),
        'Attempt cross organization reversal',
        user,
      ),
    ).rejects.toThrow(/not found/i);

    const unchanged: any = await entries.findById(original._id).lean();

    expect(unchanged.reversedBy).toBeUndefined();
  });

  it('rolls back the original claim when reversal posting fails', async () => {
    const original = await createOriginalEntry();

    const postSpy = jest
      .spyOn(posting, 'postInTransaction')
      .mockRejectedValueOnce(
        new Error('Simulated reversal posting failure'),
      );

    await expect(
      service.reverse(
        ctx,
        String(original._id),
        'Test transaction rollback after posting failure',
        user,
      ),
    ).rejects.toThrow(/Simulated reversal posting failure/);

    postSpy.mockRestore();

    const unchanged: any = await entries.findById(original._id).lean();

    expect(unchanged.reversedBy).toBeUndefined();

    expect(
      await entries.countDocuments({
        organizationId: orgId,
        sourceId: `journal-reversal:${original._id}`,
      }),
    ).toBe(0);
  });

  it('allows only one successful reversal under concurrent requests', async () => {
    const original = await createOriginalEntry();

    const results = await Promise.allSettled([
      service.reverse(
        ctx,
        String(original._id),
        'Concurrent reversal request number one',
        user,
      ),
      service.reverse(
        ctx,
        String(original._id),
        'Concurrent reversal request number two',
        user,
      ),
    ]);

    const fulfilled = results.filter(
      (result) => result.status === 'fulfilled',
    );

    const rejected = results.filter(
      (result) => result.status === 'rejected',
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    expect(
      await entries.countDocuments({
        organizationId: orgId,
        sourceId: `journal-reversal:${original._id}`,
      }),
    ).toBe(1);

    const originalAfter: any = await entries.findById(original._id).lean();

    expect(originalAfter.reversedBy).toBeTruthy();

    const reversal: any = await entries.findOne({
      organizationId: orgId,
      journalNumber: originalAfter.reversedBy,
    }).lean();

    expect(reversal).toBeTruthy();
    expect(reversal.reversalOf).toBe(original.journalNumber);
  });
});

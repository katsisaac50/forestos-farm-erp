import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  MongooseModule,
  getConnectionToken,
  getModelToken,
} from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';

import {
  RegenerationPlan,
  RegenerationPlanSchema,
  RegenerationCost,
  RegenerationCostSchema,
  SurvivalCheck,
  SurvivalCheckSchema,
} from './regeneration.schema';
import { RegenerationService } from './regeneration.service';
import { RegenerationGlService } from './regeneration-gl.service';

import {
  Plantation,
  PlantationSchema,
} from '../plantations/plantation.schema';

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
import {
  JournalSequence,
  JournalSequenceSchema,
} from '../accounting/journal-sequence.schema';
import { PostingService } from '../accounting/posting.service';
import { LockedPeriodError } from '../accounting/accounting.errors';
import { UnitOfWork } from '../common/unit-of-work';
import { AuditService } from '../audit/audit.service';
import { OrganizationContext } from '../organizations/organization-context';

describe('RegenerationService (tenant, accounting and transaction integration)', () => {
  let mongo: MongoMemoryReplSet;
  let conn: Connection;
  let service: RegenerationService;

  let plans: Model<any>;
  let costs: Model<any>;
  let checks: Model<any>;
  let plantations: Model<any>;
  let entries: Model<any>;
  let journalLines: Model<any>;
  let accounts: Model<any>;
  let periods: Model<any>;
  let sequences: Model<any>;

  const orgId = new Types.ObjectId().toHexString();
  const otherOrgId = new Types.ObjectId().toHexString();

  const ctx = {
    organizationId: orgId,
    userId: 'regeneration-test-user',
    roles: ['owner'],
  } as OrganizationContext;

  const otherCtx = {
    organizationId: otherOrgId,
    userId: 'other-organization-user',
    roles: ['owner'],
  } as OrganizationContext;

  const actor = 'regeneration-test@example.com';

  const planInput = (overrides: Record<string, any> = {}) => ({
    planName: 'North Ridge regeneration',
    blockId: 'BLOCK-A',
    method: 'replanting',
    plannedStartDate: new Date().toISOString(),
    targetSeedlings: 1000,
    nurseryStockAvailable: 600,
    targetAreaAcres: 1,
    ...overrides,
  });

  const costInput = (planId: string, overrides: Record<string, any> = {}) => ({
    planId,
    category: 'Seedlings',
    amountUgx: 250000,
    date: new Date().toISOString(),
    description: 'Eucalyptus replacement seedlings',
    supplierOrReference: 'SUPPLIER-001',
    ...overrides,
  });

  const checkInput = (planId: string, overrides: Record<string, any> = {}) => ({
    planId,
    checkDate: new Date().toISOString(),
    sampleSize: 100,
    liveCount: 85,
    deadOrMissingCount: 15,
    sampleMethod: 'Systematic sample',
    replacementAction: 'Replace missing seedlings',
    findings: 'Field survival assessment',
    ...overrides,
  });

  const auditMock = {
    record: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
    });

    const mod = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongo.getUri()),
        MongooseModule.forFeature([
          { name: RegenerationPlan.name, schema: RegenerationPlanSchema },
          { name: RegenerationCost.name, schema: RegenerationCostSchema },
          { name: SurvivalCheck.name, schema: SurvivalCheckSchema },
          { name: Plantation.name, schema: PlantationSchema },
          { name: JournalEntry.name, schema: JournalEntrySchema },
          { name: JournalLine.name, schema: JournalLineSchema },
          { name: ChartOfAccount.name, schema: ChartOfAccountSchema },
          { name: AccountingPeriod.name, schema: AccountingPeriodSchema },
          { name: JournalSequence.name, schema: JournalSequenceSchema },
        ]),
      ],
      providers: [
        PostingService,
        RegenerationGlService,
        RegenerationService,
        UnitOfWork,
        {
          provide: AuditService,
          useValue: auditMock,
        },
      ],
    }).compile();

    service = mod.get(RegenerationService);
    conn = mod.get<Connection>(getConnectionToken());

    plans = mod.get(getModelToken(RegenerationPlan.name));
    costs = mod.get(getModelToken(RegenerationCost.name));
    checks = mod.get(getModelToken(SurvivalCheck.name));
    plantations = mod.get(getModelToken(Plantation.name));

    entries = mod.get(getModelToken(JournalEntry.name));
    journalLines = mod.get(getModelToken(JournalLine.name));
    accounts = mod.get(getModelToken(ChartOfAccount.name));
    periods = mod.get(getModelToken(AccountingPeriod.name));
    sequences = mod.get(getModelToken(JournalSequence.name));

    await Promise.all([
      plans.init(),
      costs.init(),
      checks.init(),
      plantations.init(),
      entries.init(),
      journalLines.init(),
      accounts.init(),
      periods.init(),
      sequences.init(),
    ]);
  }, 180000);

  afterAll(async () => {
    if (conn) await conn.close();
    if (mongo) await mongo.stop();
  }, 30000);

  beforeEach(async () => {
    jest.clearAllMocks();

    await Promise.all([
      plans.deleteMany({}),
      costs.deleteMany({}),
      checks.deleteMany({}),
      plantations.deleteMany({}),
      entries.deleteMany({}),
      accounts.deleteMany({}),
      periods.deleteMany({}),
      sequences.deleteMany({}),
      conn.collection('journallines').deleteMany({}),
    ]);

    await accounts.insertMany([
      {
        organizationId: orgId,
        code: '1000',
        name: 'Cash and Bank',
        type: 'asset',
        normalSide: 'debit',
        active: true,
        isSystem: true,
      },
      {
        organizationId: orgId,
        code: '1300',
        name: 'Biological Assets',
        type: 'asset',
        normalSide: 'debit',
        active: true,
        isSystem: true,
      },
    ]);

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

    await plantations.create({
      organizationId: orgId,
      blockId: 'BLOCK-A',
      location: 'North Ridge',
      areaAcres: 1,
      createdBy: actor,
    });

    await plantations.create({
      organizationId: otherOrgId,
      blockId: 'BLOCK-FOREIGN',
      location: 'Other Organisation',
      areaAcres: 1,
      createdBy: actor,
    });
  });

  async function createPlan() {
    return service.createPlan(planInput(), { email: actor }, ctx);
  }

  it('creates a plan linked to a valid plantation block and derives tenant identity', async () => {
    const row: any = await createPlan();

    expect(row._id).toBeTruthy();
    expect(row.blockId).toBe('BLOCK-A');
    expect(row.organizationId).toBe(orgId);
    expect(row.createdBy).toBe(ctx.userId);

    const persisted: any = await plans.findById(row._id).lean();

    expect(persisted).toBeTruthy();
    expect(persisted.organizationId).toBe(orgId);
    expect(auditMock.record).toHaveBeenCalledWith(
      actor,
      'created',
      'regeneration_plan',
      String(row._id),
      expect.any(String),
    );
  });

  it('rejects a block that does not exist in the organisation', async () => {
    await expect(
      service.createPlan(
        planInput({ blockId: 'UNKNOWN-BLOCK' }),
        { email: actor },
        ctx,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(await plans.countDocuments({})).toBe(0);
  });

  it('rejects a block belonging to another organisation', async () => {
    await expect(
      service.createPlan(
        planInput({ blockId: 'BLOCK-FOREIGN' }),
        { email: actor },
        ctx,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(await plans.countDocuments({})).toBe(0);
  });

  it('allows ordinary plan updates without changing the canonical block', async () => {
    const plan: any = await createPlan();

    const updated: any = await service.updatePlan(
      String(plan._id),
      { targetSeedlings: 1500, notes: 'Updated planting target' },
      { email: actor },
      ctx,
    );

    expect(updated.targetSeedlings).toBe(1500);
    expect(updated.notes).toBe('Updated planting target');
    expect(updated.blockId).toBe('BLOCK-A');
  });

  it('rejects attempts to change the canonical block identity', async () => {
    const plan: any = await createPlan();

    await expect(
      service.updatePlan(
        String(plan._id),
        { blockId: 'BLOCK-FOREIGN' },
        { email: actor },
        ctx,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const persisted: any = await plans.findById(plan._id).lean();

    expect(persisted.blockId).toBe('BLOCK-A');
  });

  it('rejects attempts to change protected tenant and creator fields', async () => {
    const plan: any = await createPlan();

    await expect(
      service.updatePlan(
        String(plan._id),
        { organizationId: otherOrgId },
        { email: actor },
        ctx,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.updatePlan(
        String(plan._id),
        { createdBy: 'attacker@example.com' },
        { email: actor },
        ctx,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    const persisted: any = await plans.findById(plan._id).lean();

    expect(persisted.organizationId).toBe(orgId);
    expect(persisted.createdBy).toBe(ctx.userId);
  });

  it('rejects a missing update payload', async () => {
    const plan: any = await createPlan();

    await expect(
      service.updatePlan(
        String(plan._id),
        null,
        { email: actor },
        ctx,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates a cost and its linked balanced GL journal in one transaction', async () => {
    const plan: any = await createPlan();

    const cost: any = await service.createCost(
      costInput(String(plan._id)),
      { email: actor },
      ctx,
    );

    expect(cost._id).toBeTruthy();
    expect(cost.organizationId).toBe(orgId);
    expect(cost.journalEntryId).toBeTruthy();

    const persisted: any = await costs.findById(cost._id).lean();

    expect(persisted).toBeTruthy();
    expect(String(persisted.journalEntryId)).toBe(
      String(cost.journalEntryId),
    );

    const journal: any = await entries.findOne({
      organizationId: orgId,
      sourceType: 'RegenerationCost',
      sourceId: String(cost._id),
    }).lean();

    expect(journal).toBeTruthy();
    expect(String(journal._id)).toBe(String(cost.journalEntryId));

    const lines: any[] = await journalLines.find({
      journalEntryId: journal._id,
    }).lean();

    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          accountCode: '1300',
          debit: 250000,
          credit: 0,
        }),
        expect.objectContaining({
          accountCode: '1000',
          debit: 0,
          credit: 250000,
        }),
      ]),
    );

    const debit = lines.reduce(
      (sum, line) => sum + Number(line.debit || 0),
      0,
    );
    const credit = lines.reduce(
      (sum, line) => sum + Number(line.credit || 0),
      0,
    );

    expect(debit).toBe(credit);
  });

  it('rolls back the cost and journal when the accounting period is locked', async () => {
    const plan: any = await createPlan();

    await periods.updateOne(
      { organizationId: orgId },
      { $set: { locked: true, status: 'locked' } },
    );

    await expect(
      service.createCost(
        costInput(String(plan._id)),
        { email: actor },
        ctx,
      ),
    ).rejects.toBeInstanceOf(LockedPeriodError);

    expect(await costs.countDocuments({})).toBe(0);
    expect(await entries.countDocuments({})).toBe(0);
    expect(await conn.collection('journallines').countDocuments({})).toBe(0);
  });

  it('retains a zero-value cost without creating a journal entry', async () => {
    const plan: any = await createPlan();

    const cost: any = await service.createCost(
      costInput(String(plan._id), { amountUgx: 0 }),
      { email: actor },
      ctx,
    );

    expect(cost.amountUgx).toBe(0);
    expect(cost.journalEntryId).toBeFalsy();

    expect(await costs.countDocuments({})).toBe(1);
    expect(await entries.countDocuments({})).toBe(0);
  });

  it('rejects a cost linked to another organisation plan', async () => {
    const foreignPlan: any = await plans.create({
      organizationId: otherOrgId,
      planName: 'Foreign plan',
      blockId: 'BLOCK-FOREIGN',
      method: 'replanting',
      plannedStartDate: new Date().toISOString(),
      createdBy: actor,
    });

    await expect(
      service.createCost(
        costInput(String(foreignPlan._id)),
        { email: actor },
        ctx,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(await costs.countDocuments({})).toBe(0);
    expect(await entries.countDocuments({})).toBe(0);
  });

  it('rejects cost listing filtered by another organisation plan', async () => {
    const foreignPlan: any = await plans.create({
      organizationId: otherOrgId,
      planName: 'Foreign plan',
      blockId: 'BLOCK-FOREIGN',
      method: 'replanting',
      plannedStartDate: new Date().toISOString(),
      createdBy: actor,
    });

    await expect(
      service.listCosts(ctx, String(foreignPlan._id)),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('creates a survival check with tenant and recorder derived from context', async () => {
    const plan: any = await createPlan();

    const check: any = await service.createCheck(
      checkInput(String(plan._id)),
      { email: actor },
      ctx,
    );

    expect(check.organizationId).toBe(orgId);
    expect(check.recordedBy).toBe(actor);
    expect(check.sampleSize).toBe(100);
    expect(check.liveCount).toBe(85);
    expect(check.deadOrMissingCount).toBe(15);

    expect(await checks.countDocuments({
      organizationId: orgId,
      planId: String(plan._id),
    })).toBe(1);
  });

  it('rejects survival counts that do not reconcile to the sample size', async () => {
    const plan: any = await createPlan();

    await expect(
      service.createCheck(
        checkInput(String(plan._id), {
          sampleSize: 100,
          liveCount: 80,
          deadOrMissingCount: 10,
        }),
        { email: actor },
        ctx,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(await checks.countDocuments({})).toBe(0);
  });

  it('rejects fractional survival counts', async () => {
    const plan: any = await createPlan();

    await expect(
      service.createCheck(
        checkInput(String(plan._id), {
          sampleSize: 100,
          liveCount: 85.5,
          deadOrMissingCount: 14.5,
        }),
        { email: actor },
        ctx,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(await checks.countDocuments({})).toBe(0);
  });

  it('rejects survival checks linked to another organisation plan', async () => {
    const foreignPlan: any = await plans.create({
      organizationId: otherOrgId,
      planName: 'Foreign plan',
      blockId: 'BLOCK-FOREIGN',
      method: 'replanting',
      plannedStartDate: new Date().toISOString(),
      createdBy: actor,
    });

    await expect(
      service.createCheck(
        checkInput(String(foreignPlan._id)),
        { email: actor },
        ctx,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(await checks.countDocuments({})).toBe(0);
  });

  it('rejects survival-check listing filtered by another organisation plan', async () => {
    const foreignPlan: any = await plans.create({
      organizationId: otherOrgId,
      planName: 'Foreign plan',
      blockId: 'BLOCK-FOREIGN',
      method: 'replanting',
      plannedStartDate: new Date().toISOString(),
      createdBy: actor,
    });

    await expect(
      service.listChecks(ctx, String(foreignPlan._id)),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});



import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  MongooseModule,
  getConnectionToken,
  getModelToken,
} from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';

import { BiologicalAssetsService } from './biological-assets.service';
import type {
  CreateAssetInput,
  CreateValuationInput,
} from './biological-assets.service';
import {
  Plantation,
  PlantationSchema,
} from '../plantations/plantation.schema';
import {
  BiologicalAsset,
  BiologicalAssetSchema,
  BiologicalValuation,
  BiologicalValuationSchema,
} from './biological-assets.schema';
import { BiologicalAssetsGlService } from './biological-assets-gl.service';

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
import { OrganizationContext } from '../organizations/organization-context';
import { UnitOfWork } from '../common/unit-of-work';

describe('BiologicalAssetsService (transactional GL integration)', () => {
  let mongo: MongoMemoryReplSet;
  let conn: Connection;
  let service: BiologicalAssetsService;
  let plantations: Model<Plantation>;
  let assets: Model<BiologicalAsset>;
  let valuations: Model<BiologicalValuation>;
  let entries: Model<any>;
  let journalLines: Model<any>;
  let accounts: Model<any>;
  let periods: Model<any>;
  let sequences: Model<any>;

  const orgId = new Types.ObjectId().toHexString();
  const otherOrgId = new Types.ObjectId().toHexString();

  const ctx = {
    organizationId: orgId,
    userId: 'biological-assets-test-user',
    roles: ['owner'],
  } as OrganizationContext;

  const otherCtx = {
    organizationId: otherOrgId,
    userId: 'other-organization-user',
    roles: ['owner'],
  } as OrganizationContext;

  const actor = 'biological-assets-test-actor';
  const blockId = 'EUC-BLOCK-001';

  const assetInput = (
    overrides: Partial<CreateAssetInput> = {},
  ): CreateAssetInput => ({
    blockId,
    plantedDate: new Date().toISOString(),
    areaAcres: 1,
    species: 'Eucalyptus GU7',
    costBasisUgx: 5000,
    estimatedVolume: 10,
    volumeUnit: 'm3',
    fairValuePerUnitUgx: 100,
    ...overrides,
  });

  const valuationInput = (
    overrides: Partial<CreateValuationInput> = {},
  ): CreateValuationInput => ({
    blockId,
    valuationDate: new Date().toISOString(),
    estimatedVolume: 12,
    fairValuePerUnitUgx: 100,
    valuationMethod: 'market',
    notes: 'Integration test valuation',
    ...overrides,
  });

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
    });

    const mod = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongo.getUri()),
        MongooseModule.forFeature([
          {
            name: BiologicalAsset.name,
            schema: BiologicalAssetSchema,
          },
          {
            name: Plantation.name,
            schema: PlantationSchema,
          },
          {
            name: BiologicalValuation.name,
            schema: BiologicalValuationSchema,
          },
          {
            name: JournalEntry.name,
            schema: JournalEntrySchema,
          },
          {
            name: JournalLine.name,
            schema: JournalLineSchema,
          },
          {
            name: ChartOfAccount.name,
            schema: ChartOfAccountSchema,
          },
          {
            name: AccountingPeriod.name,
            schema: AccountingPeriodSchema,
          },
          {
            name: JournalSequence.name,
            schema: JournalSequenceSchema,
          },
        ]),
      ],
      providers: [
        PostingService,
        BiologicalAssetsGlService,
        BiologicalAssetsService,
        UnitOfWork,
      ],
    }).compile();

    service = mod.get(BiologicalAssetsService);
    conn = mod.get<Connection>(getConnectionToken());

    assets = mod.get(getModelToken(BiologicalAsset.name));
    valuations = mod.get(getModelToken(BiologicalValuation.name));
    entries = mod.get(getModelToken(JournalEntry.name));
    journalLines = mod.get(getModelToken(JournalLine.name));
    accounts = mod.get(getModelToken(ChartOfAccount.name));
    periods = mod.get(getModelToken(AccountingPeriod.name));
    sequences = mod.get(getModelToken(JournalSequence.name));
    plantations = mod.get(getModelToken(Plantation.name));

    await Promise.all([
      assets.init(),
      valuations.init(),
      entries.init(),
      journalLines.init(),
      accounts.init(),
      periods.init(),
      sequences.init(),
      plantations.init(),
    ]);
  }, 180000);

  afterAll(async () => {
    if (conn) await conn.close();
    if (mongo) await mongo.stop();
  }, 30000);

  beforeEach(async () => {
    await Promise.all([
      assets.deleteMany({}),
      valuations.deleteMany({}),
      entries.deleteMany({}),
      accounts.deleteMany({}),
      periods.deleteMany({}),
      sequences.deleteMany({}),
      plantations.deleteMany({}),
      conn.collection('journallines').deleteMany({}),
    ]);

    await plantations.create({
      blockId,
      organizationId: orgId,
      location: 'Integration Test Block',
      areaAcres: 1,
      createdBy: actor,
    });

    await accounts.insertMany([
      {
        organizationId: orgId,
        code: '1300',
        name: 'Biological Assets: Growing Trees',
        type: 'asset',
        normalSide: 'debit',
        active: true,
        isSystem: true,
      },
      {
        organizationId: orgId,
        code: '3000',
        name: "Owner's Capital",
        type: 'equity',
        normalSide: 'credit',
        active: true,
        isSystem: true,
      },
      {
        organizationId: orgId,
        code: '4030',
        name: 'Biological Asset Revaluation Gain',
        type: 'revenue',
        normalSide: 'credit',
        active: true,
        isSystem: true,
      },
      {
        organizationId: orgId,
        code: '6320',
        name: 'Biological Asset Revaluation Loss',
        type: 'expense',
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
  });

  it('creates an asset, initial valuation and both GL postings atomically', async () => {
    const asset = await service.createAsset(
      ctx,
      assetInput(),
      actor,
    );

    expect(asset._id).toBeTruthy();
    expect(asset.fairValueUgx).toBe(1000);
    expect(asset.costBasisUgx).toBe(5000);

    const capitalisation: any = await entries.findOne({
      organizationId: orgId,
      sourceType: 'BiologicalAssetCapitalisation',
      sourceId: String(asset._id),
    }).lean();

    expect(capitalisation).toBeTruthy();

    const valuation: any = await valuations.findOne({
      organizationId: orgId,
      blockId,
    }).lean();

    expect(valuation).toBeTruthy();
    expect(valuation.newFairValueUgx).toBe(1000);
    expect(valuation.gainLossUgx).toBe(1000);
    expect(valuation.journalEntryId).toBeTruthy();

    const valuationJournal: any = await entries.findById(
      valuation.journalEntryId,
    ).lean();

    expect(valuationJournal).toBeTruthy();
    expect(valuationJournal.sourceType).toBe('BiologicalValuation');
    expect(valuationJournal.sourceId).toBe(String(valuation._id));

    const capitalisationLines: any[] = await journalLines.find({
      journalEntryId: capitalisation!._id,
    }).lean();

    expect(capitalisationLines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          accountCode: '1300',
          debit: 5000,
          credit: 0,
        }),
        expect.objectContaining({
          accountCode: '3000',
          debit: 0,
          credit: 5000,
        }),
      ]),
    );

    const valuationLines: any[] = await journalLines.find({
      journalEntryId: valuationJournal._id,
    }).lean();

    expect(valuationLines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          accountCode: '1300',
          debit: 1000,
          credit: 0,
        }),
        expect.objectContaining({
          accountCode: '4030',
          debit: 0,
          credit: 1000,
        }),
      ]),
    );

    expect(await assets.countDocuments({ organizationId: orgId })).toBe(1);
    expect(await valuations.countDocuments({ organizationId: orgId })).toBe(1);
    expect(await entries.countDocuments({ organizationId: orgId })).toBe(2);
  });

  it('rolls back asset and capitalisation when the accounting period is locked', async () => {
    await periods.updateMany(
      { organizationId: orgId },
      { $set: { locked: true } },
    );

    await expect(
      service.createAsset(ctx, assetInput(), actor),
    ).rejects.toBeInstanceOf(LockedPeriodError);

    expect(await assets.countDocuments({})).toBe(0);
    expect(await valuations.countDocuments({})).toBe(0);
    expect(await entries.countDocuments({})).toBe(0);
    expect(await conn.collection('journallines').countDocuments({})).toBe(0);
    expect(await sequences.countDocuments({})).toBe(0);
  });

  it('rolls back asset and initial valuation when valuation GL posting fails', async () => {
    await periods.updateMany(
      { organizationId: orgId },
      { $set: { locked: true } },
    );

    // Zero cost skips capitalisation, so failure occurs at initial valuation posting.
    await expect(
      service.createAsset(
        ctx,
        assetInput({ costBasisUgx: 0 }),
        actor,
      ),
    ).rejects.toBeInstanceOf(LockedPeriodError);

    expect(await assets.countDocuments({})).toBe(0);
    expect(await valuations.countDocuments({})).toBe(0);
    expect(await entries.countDocuments({})).toBe(0);
    expect(await conn.collection('journallines').countDocuments({})).toBe(0);
  });

  it('posts revaluation gains and losses with the correct accounting entries', async () => {
    await service.createAsset(
      ctx,
      assetInput({ costBasisUgx: 0 }),
      actor,
    );

    const gain = await service.revalue(
      ctx,
      valuationInput({ estimatedVolume: 12 }),
      actor,
    );

    expect(gain.previousFairValueUgx).toBe(1000);
    expect(gain.newFairValueUgx).toBe(1200);
    expect(gain.gainLossUgx).toBe(200);
    expect(gain.journalEntryId).toBeTruthy();

    const gainEntry: any = await entries.findOne({
      organizationId: orgId,
      sourceType: 'BiologicalValuation',
      sourceId: String(gain._id),
    }).lean();

    expect(gainEntry).toBeTruthy();

    const gainLines: any[] = await journalLines.find({
      journalEntryId: gainEntry._id,
    }).lean();

    expect(gainLines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          accountCode: '1300',
          debit: 200,
          credit: 0,
        }),
        expect.objectContaining({
          accountCode: '4030',
          debit: 0,
          credit: 200,
        }),
      ]),
    );

    const loss = await service.revalue(
      ctx,
      valuationInput({ estimatedVolume: 9 }),
      actor,
    );

    expect(loss.previousFairValueUgx).toBe(1200);
    expect(loss.newFairValueUgx).toBe(900);
    expect(loss.gainLossUgx).toBe(-300);
    expect(loss.journalEntryId).toBeTruthy();

    const lossEntry: any = await entries.findOne({
      organizationId: orgId,
      sourceType: 'BiologicalValuation',
      sourceId: String(loss._id),
    }).lean();

    expect(lossEntry).toBeTruthy();

    const lossLines: any[] = await journalLines.find({
      journalEntryId: lossEntry._id,
    }).lean();

    expect(lossLines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          accountCode: '6320',
          debit: 300,
          credit: 0,
        }),
        expect.objectContaining({
          accountCode: '1300',
          debit: 0,
          credit: 300,
        }),
      ]),
    );

    const updatedAsset: any = await assets.findOne({
      organizationId: orgId,
      blockId,
    }).lean();

    expect(updatedAsset.fairValueUgx).toBe(900);
    expect(updatedAsset.estimatedVolume).toBe(9);
    expect(updatedAsset.lastValuationBy).toBe(actor);
  });

  it('records a zero-gain valuation without creating an unnecessary GL entry', async () => {
    await service.createAsset(
      ctx,
      assetInput({ costBasisUgx: 0 }),
      actor,
    );

    const entriesBefore = await entries.countDocuments({
      organizationId: orgId,
    });

    const valuation = await service.revalue(
      ctx,
      valuationInput({ estimatedVolume: 10 }),
      actor,
    );

    expect(valuation.gainLossUgx).toBe(0);
    expect(valuation.journalEntryId).toBeUndefined();

    expect(
      await entries.countDocuments({ organizationId: orgId }),
    ).toBe(entriesBefore);

    const updatedAsset: any = await assets.findOne({
      organizationId: orgId,
      blockId,
    }).lean();

    expect(updatedAsset.fairValueUgx).toBe(1000);
    expect(updatedAsset.lastValuationBy).toBe(actor);
    expect(updatedAsset.lastValuationDate).toBeTruthy();
  });

  it('prevents another organization from reading or revaluing an asset', async () => {
    await service.createAsset(
      ctx,
      assetInput(),
      actor,
    );

    expect(await service.list(otherCtx)).toHaveLength(0);

    expect(
      await service.listValuations(otherCtx, blockId),
    ).toHaveLength(0);

    await expect(
      service.revalue(
        otherCtx,
        valuationInput({ estimatedVolume: 20 }),
        actor,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    const original: any = await assets.findOne({
      organizationId: orgId,
      blockId,
    }).lean();

    expect(original.fairValueUgx).toBe(1000);
    expect(await assets.countDocuments({ organizationId: orgId })).toBe(1);
    expect(await assets.countDocuments({ organizationId: otherOrgId })).toBe(0);
  });

  it('rolls back a revaluation when the accounting period is locked', async () => {
    await service.createAsset(
      ctx,
      assetInput({ costBasisUgx: 0 }),
      actor,
    );

    await periods.updateMany(
      { organizationId: orgId },
      { $set: { locked: true } },
    );

    await expect(
      service.revalue(
        ctx,
        valuationInput({ estimatedVolume: 15 }),
        actor,
      ),
    ).rejects.toBeInstanceOf(LockedPeriodError);

    const persistedAsset: any = await assets.findOne({
      organizationId: orgId,
      blockId,
    }).lean();

    expect(persistedAsset.fairValueUgx).toBe(1000);
    expect(persistedAsset.estimatedVolume).toBe(10);

    // Only the initial valuation remains.
    expect(await valuations.countDocuments({ organizationId: orgId })).toBe(1);

    // Only the initial valuation journal remains.
    expect(await entries.countDocuments({ organizationId: orgId })).toBe(1);
  });

  it('rejects asset creation when the plantation block does not exist', async () => {
  await expect(
    service.createAsset(
      ctx,
      assetInput({ blockId: 'MISSING-BLOCK' }),
      actor,
    ),
  ).rejects.toBeInstanceOf(NotFoundException);

  expect(await assets.countDocuments({})).toBe(0);
  expect(await valuations.countDocuments({})).toBe(0);
  expect(await entries.countDocuments({})).toBe(0);
  expect(await conn.collection('journallines').countDocuments({})).toBe(0);
});

it('rejects asset creation when the plantation belongs to another organisation', async () => {
  await plantations.create({
    blockId: 'OTHER-ORG-BLOCK',
    organizationId: otherOrgId,
    location: 'Other Organisation Block',
    areaAcres: 1,
    createdBy: actor,
  });

  await expect(
    service.createAsset(
      ctx,
      assetInput({ blockId: 'OTHER-ORG-BLOCK' }),
      actor,
    ),
  ).rejects.toBeInstanceOf(NotFoundException);

  expect(await assets.countDocuments({})).toBe(0);
  expect(await valuations.countDocuments({})).toBe(0);
  expect(await entries.countDocuments({})).toBe(0);
  expect(await conn.collection('journallines').countDocuments({})).toBe(0);
});
});

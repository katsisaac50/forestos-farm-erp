import { Test } from '@nestjs/testing';
import {
  MongooseModule,
  getConnectionToken,
  getModelToken,
} from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';

import {
  GrowerContract,
  GrowerContractSchema,
  HarvestLot,
  HarvestLotSchema,
  LotSale,
  LotSaleSchema,
} from './harvest-intake.schema';
import { HarvestService } from './harvest-intake.service';
import { HarvestGlService } from './harvest-intake-gl.service';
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
import {
  IntegrationOutboxEvent,
  IntegrationOutboxEventSchema,
} from '../integration-outbox/integration-outbox.schema';
import { IntegrationOutboxService } from '../integration-outbox/integration-outbox.service';
import { OrganizationContext } from '../organizations/organization-context';

describe('HarvestService (transactional GL and outbox integration)', () => {
  let mongo: MongoMemoryReplSet;
  let conn: Connection;
  let service: HarvestService;

  let contracts: Model<any>;
  let lots: Model<any>;
  let sales: Model<any>;
  let entries: Model<any>;
  let accounts: Model<any>;
  let periods: Model<any>;
  let sequences: Model<any>;
  let outbox: Model<any>;
  let plantations: Model<any>;

  const orgId = new Types.ObjectId().toHexString();
  const otherOrgId = new Types.ObjectId().toHexString();

  const ctx = {
    organizationId: orgId,
    userId: 'harvest-test-user',
    roles: ['owner'],
  } as OrganizationContext;

  const otherCtx = {
    organizationId: otherOrgId,
    userId: 'other-test-user',
    roles: ['owner'],
  } as OrganizationContext;

  const actor = 'harvest-test@example.com';

  const today = () => new Date().toISOString();

  const lotInput = (overrides: Record<string, any> = {}) => ({
    lotCode: `LOT-${new Types.ObjectId().toHexString().slice(-8)}`,
    sourceType: 'own_farm' as const,
    blockId: 'BLOCK-A',
    harvestDate: today(),
    commodityType: 'timber' as const,
    unit: 'm3',
    quantity: 10,
    unitCostUgx: 20,
    ...overrides,
  });

  const saleInput = (lotId: string, overrides: Record<string, any> = {}) => ({
    lotId,
    saleCode: `SALE-${new Types.ObjectId().toHexString().slice(-8)}`,
    saleDate: today(),
    quantitySold: 4,
    unitPriceUgx: 30,
    buyerName: 'Test Buyer',
    paymentStatus: 'paid' as const,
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
          { name: GrowerContract.name, schema: GrowerContractSchema },
          { name: HarvestLot.name, schema: HarvestLotSchema },
          { name: LotSale.name, schema: LotSaleSchema },
          { name: Plantation.name, schema: PlantationSchema },          { name: JournalEntry.name, schema: JournalEntrySchema },
          { name: JournalLine.name, schema: JournalLineSchema },
          { name: ChartOfAccount.name, schema: ChartOfAccountSchema },
          { name: AccountingPeriod.name, schema: AccountingPeriodSchema },
          { name: JournalSequence.name, schema: JournalSequenceSchema },

          {
            name: IntegrationOutboxEvent.name,
            schema: IntegrationOutboxEventSchema,
          },
        ]),
      ],
      providers: [
        PostingService,
        HarvestGlService,
        HarvestService,
        UnitOfWork,
        IntegrationOutboxService,
      ],
    }).compile();

    service = mod.get(HarvestService);
    conn = mod.get<Connection>(getConnectionToken());

    contracts = mod.get(getModelToken(GrowerContract.name));
    lots = mod.get(getModelToken(HarvestLot.name));
    sales = mod.get(getModelToken(LotSale.name));

    entries = mod.get(getModelToken(JournalEntry.name));
    accounts = mod.get(getModelToken(ChartOfAccount.name));
    periods = mod.get(getModelToken(AccountingPeriod.name));
    sequences = mod.get(getModelToken(JournalSequence.name));
    outbox = mod.get(getModelToken(IntegrationOutboxEvent.name));
    plantations = mod.get(getModelToken(Plantation.name));

    await Promise.all([
      contracts.init(),
      lots.init(),
      sales.init(),
      entries.init(),
      accounts.init(),
      periods.init(),
      sequences.init(),
      outbox.init(),
      plantations.init(),
    ]);
  }, 180000);

  afterAll(async () => {
    if (conn) await conn.close();
    if (mongo) await mongo.stop();
  }, 30000);

  beforeEach(async () => {
    await Promise.all([
      contracts.deleteMany({}),
      lots.deleteMany({}),
      sales.deleteMany({}),
      entries.deleteMany({}),
      accounts.deleteMany({}),
      periods.deleteMany({}),
      sequences.deleteMany({}),
      outbox.deleteMany({}),
      plantations.deleteMany({}),
      conn.collection('journallines').deleteMany({}),
    ]);

    await accounts.insertMany(
      [
        '1000',
        '1010',
        '1100',
        '1220',
        '1300',
        '2000',
        '4000',
        '4010',
        '5000',
        '5010',
      ].map((code) => ({
        organizationId: orgId,
        code,
        name: `Test account ${code}`,
        type: 'asset',
        normalSide: 'debit',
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

    await plantations.create({
      organizationId: orgId,
      blockId: 'BLOCK-A',
      location: 'Test Plantation',
      areaAcres: 1,
      createdBy: actor,
    });
  });

  it('creates an own-farm lot, GL journal and outbox event in one transaction', async () => {
    const lot: any = await service.createLot(
      ctx,
      lotInput(),
      actor,
    );

    expect(lot._id).toBeTruthy();
    expect(lot.journalEntryId).toBeTruthy();

    const persistedLot: any = await lots.findOne({
      _id: lot._id,
      organizationId: orgId,
    }).lean();

    expect(persistedLot).toBeTruthy();
    expect(persistedLot.quantity).toBe(10);
    expect(persistedLot.originalQuantity).toBe(10);
    expect(persistedLot.journalEntryId).toBeTruthy();

    const journal: any = await entries.findOne({
      organizationId: orgId,
      sourceType: 'HarvestLot',
      sourceId: String(lot._id),
    }).lean();

    expect(journal).toBeTruthy();

    const event: any = await outbox.findOne({
      organizationId: orgId,
      eventId: `harvest-lot:${String(lot._id)}:created`,
    }).lean();

    expect(event).toBeTruthy();
    expect(event.eventType).toBe('harvest.lot.created');
    expect(event.status).toBe('pending');
    expect(event.payload.lotId).toBe(String(lot._id));
    expect(event.payload.journalEntryId).toBe(String(journal._id));
  });


  it('rejects an own-farm harvest when the plantation block does not exist and rolls back all records', async () => {
    await expect(
      service.createLot(
        ctx,
        lotInput({ blockId: 'MISSING-BLOCK' }),
        actor,
      ),
    ).rejects.toThrow('was not found in this organisation');

    expect(
      await lots.countDocuments({ organizationId: orgId }),
    ).toBe(0);

    expect(
      await entries.countDocuments({
        organizationId: orgId,
        sourceType: 'HarvestLot',
      }),
    ).toBe(0);

    expect(
      await outbox.countDocuments({
        organizationId: orgId,
        eventType: 'harvest.lot.created',
      }),
    ).toBe(0);
  });

  it('rejects an own-farm harvest when the block belongs to another organisation', async () => {
    const otherOrganizationId = new Types.ObjectId().toString();

    await plantations.create({
      organizationId: otherOrganizationId,
      blockId: 'OTHER-ORG-BLOCK',
      location: 'Another Organisation',
      areaAcres: 2,
      createdBy: actor,
    });

    await expect(
      service.createLot(
        ctx,
        lotInput({ blockId: 'OTHER-ORG-BLOCK' }),
        actor,
      ),
    ).rejects.toThrow('was not found in this organisation');

    expect(
      await lots.countDocuments({ organizationId: orgId }),
    ).toBe(0);

    expect(
      await entries.countDocuments({
        organizationId: orgId,
        sourceType: 'HarvestLot',
      }),
    ).toBe(0);

    expect(
      await outbox.countDocuments({
        organizationId: orgId,
        eventType: 'harvest.lot.created',
      }),
    ).toBe(0);
  });


  it('posts a grower harvest against inventory and grower payable', async () => {
    const contract: any = await service.createContract(
      ctx,
      {
        contractCode: `GC-${new Types.ObjectId().toHexString().slice(-8)}`,
        growerName: 'Test Grower',
        commodityType: 'timber',
        unit: 'm3',
        contractQuantity: 100,
        unitPriceUgx: 20,
        startDate: new Date(),
        endDate: new Date(Date.now() + 86400000 * 30),
        status: 'active',
      } as any,
      actor,
    );

    const lot: any = await service.createLot(
      ctx,
      lotInput({
        sourceType: 'grower',
        growerContractId: String(contract._id),
        blockId: 'GROWER-CONTRACT',
      }),
      actor,
    );

    expect(lot.journalEntryId).toBeTruthy();

    const journal: any = await entries.findOne({
      organizationId: orgId,
      sourceType: 'HarvestLot',
      sourceId: String(lot._id),
    }).lean();

    expect(journal).toBeTruthy();

    const event: any = await outbox.findOne({
      organizationId: orgId,
      eventType: 'harvest.lot.created',
      'payload.lotId': String(lot._id),
    }).lean();

    expect(event).toBeTruthy();
  });

  it('creates a sale, decrements stock and posts GL and outbox atomically', async () => {
    const lot: any = await service.createLot(
      ctx,
      lotInput(),
      actor,
    );

    const sale: any = await service.createSale(
      ctx,
      saleInput(String(lot._id)),
      actor,
    );

    expect(sale.journalEntryId).toBeTruthy();
    expect(sale.totalRevenueUgx).toBe(120);
    expect(sale.costBasisUgx).toBe(80);
    expect(sale.grossMarginUgx).toBe(40);

    const updatedLot: any = await lots.findOne({
      _id: lot._id,
      organizationId: orgId,
    }).lean();

    expect(updatedLot.quantity).toBe(6);
    expect(updatedLot.status).toBe('partially_sold');

    const persistedSale: any = await sales.findOne({
      _id: sale._id,
      organizationId: orgId,
    }).lean();

    expect(persistedSale).toBeTruthy();
    expect(persistedSale.journalEntryId).toBeTruthy();

    const journal: any = await entries.findOne({
      organizationId: orgId,
      sourceType: 'LotSale',
      sourceId: String(sale._id),
    }).lean();

    expect(journal).toBeTruthy();

    const event: any = await outbox.findOne({
      organizationId: orgId,
      eventId: `lot-sale:${String(sale._id)}:created`,
    }).lean();

    expect(event).toBeTruthy();
    expect(event.eventType).toBe('harvest.sale.created');
    expect(event.payload.journalEntryId).toBe(String(journal._id));
  });

  it('permits a loss-making sale and preserves the negative gross margin', async () => {
    const lot: any = await service.createLot(
      ctx,
      lotInput({ unitCostUgx: 20 }),
      actor,
    );

    const sale: any = await service.createSale(
      ctx,
      saleInput(String(lot._id), {
        quantitySold: 2,
        unitPriceUgx: 10,
      }),
      actor,
    );

    expect(sale.totalRevenueUgx).toBe(20);
    expect(sale.costBasisUgx).toBe(40);
    expect(sale.grossMarginUgx).toBe(-20);

    const persisted: any = await sales.findOne({
      _id: sale._id,
      organizationId: orgId,
    }).lean();

    expect(persisted.grossMarginUgx).toBe(-20);
    expect(persisted.journalEntryId).toBeTruthy();
  });

  it('rolls back lot, journal and outbox when the accounting period is locked', async () => {
    await periods.updateMany(
      { organizationId: orgId },
      { $set: { locked: true } },
    );

    await expect(
      service.createLot(ctx, lotInput(), actor),
    ).rejects.toBeInstanceOf(LockedPeriodError);

    expect(await lots.countDocuments({ organizationId: orgId })).toBe(0);
    expect(await entries.countDocuments({ organizationId: orgId })).toBe(0);
    expect(
      await outbox.countDocuments({ organizationId: orgId }),
    ).toBe(0);
    expect(
      await conn.collection('journallines').countDocuments({}),
    ).toBe(0);
  });

  it('rolls back a sale and stock decrement when GL posting fails', async () => {
    const lot: any = await service.createLot(
      ctx,
      lotInput(),
      actor,
    );

    await periods.updateMany(
      { organizationId: orgId },
      { $set: { locked: true } },
    );

    await expect(
      service.createSale(
        ctx,
        saleInput(String(lot._id)),
        actor,
      ),
    ).rejects.toBeInstanceOf(LockedPeriodError);

    const persistedLot: any = await lots.findOne({
      _id: lot._id,
      organizationId: orgId,
    }).lean();

    expect(persistedLot.quantity).toBe(10);
    expect(persistedLot.status).toBe('in_stock');

    expect(await sales.countDocuments({ organizationId: orgId })).toBe(0);
    expect(await entries.countDocuments({ organizationId: orgId })).toBe(1);
    expect(
      await outbox.countDocuments({ organizationId: orgId }),
    ).toBe(1);
  });

  it('rejects a sale that exceeds available stock without changing records', async () => {
    const lot: any = await service.createLot(
      ctx,
      lotInput({ quantity: 5 }),
      actor,
    );

    await expect(
      service.createSale(
        ctx,
        saleInput(String(lot._id), { quantitySold: 6 }),
        actor,
      ),
    ).rejects.toThrow();

    const persistedLot: any = await lots.findById(lot._id).lean();

    expect(persistedLot.quantity).toBe(5);
    expect(await sales.countDocuments({})).toBe(0);
    expect(await entries.countDocuments({ organizationId: orgId })).toBe(1);
    expect(await outbox.countDocuments({ organizationId: orgId })).toBe(1);
  });

  it('does not allow another organization to sell this organization lot', async () => {
    const lot: any = await service.createLot(
      ctx,
      lotInput(),
      actor,
    );

    await expect(
      service.createSale(
        otherCtx,
        saleInput(String(lot._id)),
        actor,
      ),
    ).rejects.toThrow();

    const persistedLot: any = await lots.findById(lot._id).lean();

    expect(persistedLot.quantity).toBe(10);
    expect(await sales.countDocuments({})).toBe(0);
  });
});
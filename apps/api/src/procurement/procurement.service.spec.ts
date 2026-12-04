import { Test } from '@nestjs/testing';
import { MongooseModule, getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';
import { BadRequestException } from '@nestjs/common';

import { ProcurementService } from './procurement.service';
import { ProcurementGlService } from './procurement-gl.service';
import { PostingService } from '../accounting/posting.service';
import { ApiaryGlService } from '../apiary/apiary-gl.service';
import { HivesService } from '../hives/hives.service';
import { UnitOfWork } from '../common/unit-of-work';
import {
  Supplier, SupplierSchema,
  PurchaseRequest, PurchaseRequestSchema,
  PurchaseOrder, PurchaseOrderSchema,
  PurchaseOrderLine, PurchaseOrderLineSchema,
  GoodsReceipt, GoodsReceiptSchema,
  GoodsReceiptLine, GoodsReceiptLineSchema,
} from './procurement.schema';
import { Hive, HiveSchema } from '../hives/hive.schema';
import {
  AccountingPeriod, AccountingPeriodSchema,
  ChartOfAccount, ChartOfAccountSchema,
  JournalEntry, JournalEntrySchema,
  JournalLine, JournalLineSchema,
} from '../accounting/accounting.schema';
import { JournalSequence, JournalSequenceSchema } from '../accounting/journal-sequence.schema';
import { OrganizationContext } from '../organizations/organization-context';

describe('ProcurementService (cross-module atomicity)', () => {
  let mongo: MongoMemoryReplSet;
  let conn: Connection;
  let service: ProcurementService;
  let hives: Model<any>;
  let lines: Model<any>;
  let entries: Model<any>;
  let accounts: Model<any>;
  let periods: Model<any>;
  let orders: Model<any>;

  const orgId = new Types.ObjectId().toHexString();
  const ctx = { organizationId: orgId, userId: 'owner@test', roles: ['owner'] } as OrganizationContext;

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    const mod = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongo.getUri()),
        MongooseModule.forFeature([
          { name: Supplier.name, schema: SupplierSchema },
          { name: PurchaseRequest.name, schema: PurchaseRequestSchema },
          { name: PurchaseOrder.name, schema: PurchaseOrderSchema },
          { name: PurchaseOrderLine.name, schema: PurchaseOrderLineSchema },
          { name: GoodsReceipt.name, schema: GoodsReceiptSchema },
          { name: GoodsReceiptLine.name, schema: GoodsReceiptLineSchema },
          { name: Hive.name, schema: HiveSchema },
          { name: JournalEntry.name, schema: JournalEntrySchema },
          { name: JournalLine.name, schema: JournalLineSchema },
          { name: ChartOfAccount.name, schema: ChartOfAccountSchema },
          { name: AccountingPeriod.name, schema: AccountingPeriodSchema },
          { name: JournalSequence.name, schema: JournalSequenceSchema },
        ]),
      ],
      providers: [
        UnitOfWork, PostingService, ApiaryGlService,
        ProcurementGlService, HivesService, ProcurementService,
      ],
    }).compile();

    service = mod.get(ProcurementService);
    conn = mod.get<Connection>(getConnectionToken());
    hives = mod.get(getModelToken(Hive.name));
    lines = mod.get(getModelToken(PurchaseOrderLine.name)); 
    orders = mod.get(getModelToken(PurchaseOrder.name));
    entries = mod.get(getModelToken(JournalEntry.name));
    accounts = mod.get(getModelToken(ChartOfAccount.name));
    periods = mod.get(getModelToken(AccountingPeriod.name));
  }, 180000);

  afterAll(async () => {
    if (conn) await conn.close();
    if (mongo) await mongo.stop();
  }, 30000);

  beforeEach(async () => {
    // Clear every collection
    for (const m of [hives, lines, entries, accounts, periods]) {
      await m.deleteMany({});
    }
    await conn.collection('suppliers').deleteMany({});
    await conn.collection('purchaseorders').deleteMany({});
    await conn.collection('goodsreceipts').deleteMany({});
    await conn.collection('goodsreceiptlines').deleteMany({});
    await conn.collection('journallines').deleteMany({});
    await conn.collection('journalsequences').deleteMany({});

    // Standard fixture — accounts + open period + one supplier
    await accounts.insertMany(
      ['1000', '1210', '1230', '1310', '2000', '3110', '6120'].map((code) => ({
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
    await conn.collection('suppliers').insertOne({
      organizationId: orgId,
      supplierCode: 'S1',
      name: 'Acme Bees',
      status: 'active',
    });
  });

  const supplierId = async () => {
    const s = await conn.collection('suppliers').findOne({ organizationId: orgId });
    return String(s!._id);
  };

  it('creates hive documents atomically with a PO containing hive lines', async () => {
    const order = await service.createOrder(
      {
        orderCode: 'PO-001',
        supplierId: await supplierId(),
        orderDate: '2026-12-01',
        expectedDate: '2026-12-15',
        lines: [
          { itemName: 'Langstroth Hive', itemType: 'hive', quantityOrdered: 3, unitPriceUgx: 200000 },
          { itemName: 'Smoker', itemType: 'supplies', quantityOrdered: 2, unitPriceUgx: 50000 },
        ],
      },
      'owner@test',
      orgId,
    );

    expect(order).toBeTruthy();
    expect(order.lines).toHaveLength(2);

    // Three hive docs created — same transaction as the PO
    const created = await hives.find({ organizationId: orgId }).lean();
    expect(created).toHaveLength(3);
    for (const h of created) {
      expect(h.hiveId).toMatch(/^PO-001-00\d$/);
      expect(h.purchaseCostUgx).toBe(200000);
    }

    // Three HiveAcquisition entries + three opening harvest (kg=0 so skipped)
    const acq = await entries.find({ organizationId: orgId, sourceType: 'HiveAcquisition' }).lean();
    expect(acq).toHaveLength(3);
  });

  it('rolls back hive + PO when a hive line has invalid quantity', async () => {
    await expect(
      service.createOrder(
        {
          orderCode: 'PO-002',
          supplierId: await supplierId(),
          orderDate: '2026-12-01',
          expectedDate: '2026-12-15',
          lines: [
            { itemName: 'Langstroth Hive', itemType: 'hive', quantityOrdered: 0.5, unitPriceUgx: 200000 },
          ],
        },
        'owner@test',
        orgId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    // NOTHING was committed
    expect(await conn.collection('purchaseorders').countDocuments({ orderCode: 'PO-002' })).toBe(0);
    expect(await hives.countDocuments({})).toBe(0);
    expect(await entries.countDocuments({})).toBe(0);
  });

  it('rolls back everything when the GL period is locked during receipt', async () => {
    // 1. Create a valid PO with one hive
    await service.createOrder(
      {
        orderCode: 'PO-003',
        supplierId: await supplierId(),
        orderDate: '2026-12-01',
        expectedDate: '2026-12-15',
        lines: [{ itemName: 'Langstroth Hive', itemType: 'hive', quantityOrdered: 1, unitPriceUgx: 200000 }],
      },
      'owner@test',
      orgId,
    );

    // 2. Lock the period
    await periods.updateMany({ organizationId: orgId }, { $set: { locked: true } });

    // 3. Find the PO line
    const line: any = await lines.findOne({ organizationId: orgId }).lean();
    const order: any = await orders.findOne({ organizationId: orgId }).lean();

    // 4. Try to receive — GL should reject with LockedPeriodError
    await expect(
      service.createReceipt(
        {
          orderId: String(order!._id),
          receiptCode: 'REC-003',
          receivedDate: '2026-12-10',
          lines: [{ orderLineId: String(line._id), quantityReceived: 1 }],
        },
        'owner@test',
        orgId,
      ),
    ).rejects.toThrow(/locked period/i);

    // NOTHING persisted — receipt, receipt line, line update, and order status all rolled back
    expect(await conn.collection('goodsreceipts').countDocuments({})).toBe(0);
    expect(await conn.collection('goodsreceiptlines').countDocuments({})).toBe(0);
    const lineAfter: any = await lines.findById(line._id).lean();
    expect(lineAfter.quantityReceived).toBe(0);
    const orderAfter = await conn.collection('purchaseorders').findOne({ _id: order!._id });
    expect(orderAfter!.status).toBe('draft'); 
  });
});
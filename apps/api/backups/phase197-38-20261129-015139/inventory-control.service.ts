import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model } from 'mongoose';
import { StockItem, StockItemDocument, StockMovement, StockMovementDocument } from './inventory-control.schema';
import { OrganizationContext, requireOrganizationContext } from '../organizations/organization-context';
import { organizationDocument, organizationFilter } from '../organizations/organization-scope';
import { InventoryControlGlService } from './inventory-control-gl.service';

const categories = ['seedlings','spare_parts','fuel','tools','beekeeping','fertiliser','safety','packaging','other'];
const types = ['opening_balance','receipt','issue','return','adjustment_increase','adjustment_decrease','write_off'];

function num(v: any, n: string, min = 0) {
  const x = Number(v);
  if (!Number.isFinite(x) || x < min) {
    throw new BadRequestException(`${n} must be a number >= ${min}`);
  }
  return x;
}

function date(v: any) {
  if (
    typeof v !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
    Number.isNaN(Date.parse(v)) ||
    new Date(`${v}T00:00:00.000Z`).toISOString().slice(0, 10) !== v
  ) {
    throw new BadRequestException('movementDate must be YYYY-MM-DD');
  }
  return v;
}

@Injectable()
export class InventoryControlService {
  constructor(
    @InjectModel(StockItem.name) private items: Model<StockItemDocument>,
    @InjectModel(StockMovement.name) private moves: Model<StockMovementDocument>,
    @InjectConnection() private connection: Connection,
    private readonly gl: InventoryControlGlService,
  ) {}

  async dashboard(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const itemFilter = organizationFilter(context);
    const movementFilter = organizationFilter(context);
    const [items, moves, movementCount] = await Promise.all([
      this.items.find(itemFilter).lean(),
      this.moves.find(movementFilter).sort({ createdAt: -1 }).limit(10).lean(),
      this.moves.countDocuments(movementFilter),
    ]);
    const low = items.filter(i => i.quantityOnHand <= i.reorderLevel);
    return {
      organizationId: context.organizationId,
      totals: {
        items: items.length,
        lowStock: low.length,
        stockValueUgx: items.reduce((s, i) => s + i.quantityOnHand * i.averageUnitCostUgx, 0),
        movementCount,
      },
      lowStock: low,
      recentMovements: moves,
    };
  }

  async listItems(rawContext: OrganizationContext, q: any = {}) {
    const context = requireOrganizationContext(rawContext);
    const f: any = organizationFilter(context);
    if (q.category && categories.includes(q.category)) f.category = q.category;
    if (q.lowStock === 'true') f.$expr = { $lte: ['$quantityOnHand', '$reorderLevel'] };
    return this.items.find(f).sort({ name: 1 }).lean();
  }

  async createItem(rawContext: OrganizationContext, b: any, actor = '') {
    const context = requireOrganizationContext(rawContext);
    if (!b?.itemCode?.trim() || !b?.name?.trim()) {
      throw new BadRequestException('itemCode and name are required');
    }
    if (!categories.includes(b.category)) {
      throw new BadRequestException('Invalid category');
    }

    const quantity = num(b.quantityOnHand ?? 0, 'quantityOnHand');
    const cost = num(b.averageUnitCostUgx ?? 0, 'averageUnitCostUgx');

    const payload = organizationDocument(context, {
      itemCode: b.itemCode.trim(),
      name: b.name.trim(),
      category: b.category,
      unit: b.unit || 'piece',
      quantityOnHand: 0,
      reorderLevel: num(b.reorderLevel ?? 0, 'reorderLevel'),
      averageUnitCostUgx: cost,
      storageLocation: b.storageLocation || '',
      supplier: b.supplier || '',
      linkedAssetCode: b.linkedAssetCode || '',
      notes: b.notes || '',
      createdBy: actor || context.userId || 'system',
    });

    const session = await this.connection.startSession();
    let itemId: any;

    try {
      await session.withTransaction(async () => {
        const created = await this.items.create([payload], { session });
        const item: any = created[0];
        itemId = item._id;

        if (quantity > 0) {
          await this.applyMovementInTransaction(
            context,
            {
              itemId: String(item._id),
              movementCode: `OPEN-${item.itemCode}`,
              movementType: 'opening_balance',
              movementDate: new Date().toISOString().slice(0, 10),
              quantity,
              unitCostUgx: cost,
              referenceType: 'opening_balance',
              referenceCode: item.itemCode,
              reason: 'Initial stock entry',
            },
            actor,
            session,
          );
        }
      });
    } finally {
      await session.endSession();
    }

    return this.items.findOne(organizationFilter(context, { _id: itemId })).lean();
  }

  async updateItem(rawContext: OrganizationContext, id: string, b: any) {
    const context = requireOrganizationContext(rawContext);
    const item: any = await this.items.findOne(organizationFilter(context, { _id: id }));
    if (!item) throw new NotFoundException('Stock item not found');

    for (const k of ['name', 'unit', 'storageLocation', 'supplier', 'linkedAssetCode', 'notes'] as const) {
      if (b[k] !== undefined) item[k] = b[k];
    }
    if (b.category !== undefined) {
      if (!categories.includes(b.category)) throw new BadRequestException('Invalid category');
      item.category = b.category;
    }
    if (b.reorderLevel !== undefined) item.reorderLevel = num(b.reorderLevel, 'reorderLevel');
    if (b.averageUnitCostUgx !== undefined) {
      item.averageUnitCostUgx = num(b.averageUnitCostUgx, 'averageUnitCostUgx');
    }
    await item.save();
    return item;
  }

  async listMovements(rawContext: OrganizationContext, itemId?: string) {
    const context = requireOrganizationContext(rawContext);
    const filter: any = organizationFilter(context);
    if (itemId) {
      const parent = await this.items.findOne(
        organizationFilter(context, { _id: itemId }),
      ).select({ _id: 1 }).lean();
      if (!parent) throw new NotFoundException('Stock item not found');
      filter.itemId = itemId;
    }
    return this.moves.find(filter).sort({ movementDate: -1, createdAt: -1 }).limit(500).lean();
  }

  async findMovementByCode(rawContext: OrganizationContext, code: string) {
    const context = requireOrganizationContext(rawContext);
    return this.moves.findOne(organizationFilter(context, { movementCode: code })).lean();
  }

  async postMovement(rawContext: OrganizationContext, b: any, actor = '') {
    const context = requireOrganizationContext(rawContext);

    if (!b?.itemId || !b?.movementCode?.trim()) {
      throw new BadRequestException('itemId and movementCode are required');
    }
    if (!types.includes(b.movementType)) {
      throw new BadRequestException('Invalid movementType');
    }

    const movementDate = date(b.movementDate);
    const quantity = num(b.quantity, 'quantity', 0.001);

    const session = await this.connection.startSession();
    let result: any;

    try {
      await session.withTransaction(async () => {
        result = await this.applyMovementInTransaction(
          context,
          { ...b, movementDate, quantity },
          actor,
          session,
        );
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  private async applyMovementInTransaction(
    context: OrganizationContext,
    b: any,
    actor: string,
    session: ClientSession,
  ): Promise<any> {
    const movementCode = String(b.movementCode).trim();

    const existingMovement: any = await this.moves.findOne(
      organizationFilter(context, { movementCode }),
    ).session(session).lean();

    if (existingMovement) {
      const sameRequest =
        String(existingMovement.itemId) === String(b.itemId) &&
        existingMovement.movementCode === movementCode &&
        existingMovement.movementType === b.movementType &&
        existingMovement.movementDate === b.movementDate &&
        Number(existingMovement.quantity) === Number(b.quantity) &&
        (b.unitCostUgx === undefined ||
          Number(existingMovement.unitCostUgx) === Number(b.unitCostUgx)) &&
        (existingMovement.referenceType || '') === (b.referenceType || '') &&
        (existingMovement.referenceCode || '') === (b.referenceCode || '') &&
        (existingMovement.destinationOrSource || '') === (b.destinationOrSource || '') &&
        (existingMovement.reason || '') === (b.reason || '') &&
        (existingMovement.notes || '') === (b.notes || '');

      if (!sameRequest) {
        throw new BadRequestException(
          `Movement code ${movementCode} already exists with a different payload.`,
        );
      }

      const existingItem: any = await this.items.findOne(
        organizationFilter(context, { _id: existingMovement.itemId }),
      ).session(session).lean();

      if (!existingItem) {
        throw new BadRequestException(
          `Movement ${movementCode} references a missing stock item; manual reconciliation is required.`,
        );
      }

      if (Number(existingMovement.quantity) * Number(existingMovement.unitCostUgx) > 0) {
        await this.gl.verifyMovementPosted(
          context,
          existingMovement,
          existingItem,
          session,
        );
      }

      return existingMovement;
    }

    const item: any = await this.items.findOne(
      organizationFilter(context, { _id: b.itemId }),
    ).session(session);

    if (!item) throw new NotFoundException('Stock item not found');

    const quantity = num(b.quantity, 'quantity', 0.001);
    const unitCost = num(b.unitCostUgx ?? item.averageUnitCostUgx, 'unitCostUgx');
    const movementDate = date(b.movementDate);

    let delta = quantity;
    if (['issue', 'adjustment_decrease', 'write_off'].includes(b.movementType)) {
      delta = -quantity;
    }

    const next = item.quantityOnHand + delta;
    if (next < 0) {
      throw new BadRequestException(
        `Insufficient stock: available ${item.quantityOnHand} ${item.unit}`,
      );
    }

    const prior = item.quantityOnHand;
    const priorCost = item.averageUnitCostUgx;

    if (
      ['receipt', 'return', 'opening_balance', 'adjustment_increase'].includes(b.movementType) &&
      next > 0
    ) {
      item.averageUnitCostUgx = prior + quantity > 0
        ? ((prior * priorCost) + (quantity * unitCost)) / (prior + quantity)
        : unitCost;
    }

    item.quantityOnHand = next;
    await item.save({ session });

    const movementPayload = organizationDocument(context, {
      itemId: String(item._id),
      movementCode,
      movementType: b.movementType,
      movementDate,
      quantity,
      unitCostUgx: unitCost,
      balanceAfter: next,
      referenceType: b.referenceType || '',
      referenceCode: b.referenceCode || '',
      destinationOrSource: b.destinationOrSource || '',
      reason: b.reason || '',
      notes: b.notes || '',
      createdBy: actor || context.userId || 'system',
    });

    const created = await this.moves.create([movementPayload], { session });
    const movement: any = created[0];

    const fullContext: OrganizationContext = {
      ...context,
      userId: actor || context.userId || '',
    };

    await this.gl.postMovement(
      fullContext,
      movement.toObject(),
      item.toObject(),
      session,
    );

    return movement.toObject();
  }
}


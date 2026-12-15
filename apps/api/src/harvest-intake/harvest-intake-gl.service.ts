import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';

import { PostingService } from '../accounting/posting.service';
import {
  GrowerContract,
  HarvestLot,
  LotSale,
} from './harvest-intake.schema';
import {
  OrganizationContext,
  requireOrganizationContext,
} from '../organizations/organization-context';
import { organizationFilter } from '../organizations/organization-scope';

@Injectable()
export class HarvestGlService {
  private readonly logger = new Logger(HarvestGlService.name);

  constructor(
    private readonly posting: PostingService,
    @InjectModel(HarvestLot.name)
    private readonly lots: Model<HarvestLot>,
    @InjectModel(LotSale.name)
    private readonly sales: Model<LotSale>,
    @InjectModel(GrowerContract.name)
    private readonly contracts: Model<GrowerContract>,
  ) {}

  async postOwnFarmHarvestInTransaction(
    context: OrganizationContext,
    lot: HarvestLot,
    session: ClientSession,
    biologicalAssetAccountCode = '1300',
    inventoryAccountCode = '1220',
  ): Promise<Types.ObjectId> {
    const ctx = requireOrganizationContext(context);
    const totalCost = lot.originalQuantity * lot.unitCostUgx;

    const entry = await this.posting.postInTransaction(
      ctx,
      {
        date: new Date(lot.harvestDate),
        description: `Harvest intake: ${lot.lotCode} from block ${lot.blockId}`,
        sourceType: 'HarvestLot',
        sourceId: String(lot._id),
        createdBy: lot.createdBy,
        lines: [
          {
            accountCode: inventoryAccountCode,
            debit: totalCost,
            memo: `${lot.originalQuantity} ${lot.unit} @ ${lot.unitCostUgx}`,
          },
          {
            accountCode: biologicalAssetAccountCode,
            credit: totalCost,
            memo: `Harvest from ${lot.blockId}`,
          },
        ],
      },
      session,
    );

    const updated = await this.lots.updateOne(
      organizationFilter(ctx, { _id: lot._id }),
      { $set: { journalEntryId: entry._id } },
      { session },
    );

    if (updated.matchedCount !== 1) {
      throw new NotFoundException('Harvest lot disappeared during GL posting');
    }

    return entry._id;
  }

  async postGrowerHarvestInTransaction(
    context: OrganizationContext,
    lot: HarvestLot,
    session: ClientSession,
    inventoryAccountCode = '1220',
    payableAccountCode = '2000',
  ): Promise<Types.ObjectId> {
    const ctx = requireOrganizationContext(context);
    const totalCost = lot.originalQuantity * lot.unitCostUgx;

    const entry = await this.posting.postInTransaction(
      ctx,
      {
        date: new Date(lot.harvestDate),
        description: `Grower harvest intake: ${lot.lotCode} from ${lot.blockId}`,
        sourceType: 'HarvestLot',
        sourceId: String(lot._id),
        createdBy: lot.createdBy,
        lines: [
          {
            accountCode: inventoryAccountCode,
            debit: totalCost,
            memo: `${lot.originalQuantity} ${lot.unit} @ ${lot.unitCostUgx}`,
          },
          {
            accountCode: payableAccountCode,
            credit: totalCost,
            memo: `Payable to grower for ${lot.lotCode}`,
          },
        ],
      },
      session,
    );

    const updated = await this.lots.updateOne(
      organizationFilter(ctx, { _id: lot._id }),
      { $set: { journalEntryId: entry._id } },
      { session },
    );

    if (updated.matchedCount !== 1) {
      throw new NotFoundException('Harvest lot disappeared during GL posting');
    }

    return entry._id;
  }

  async postSaleInTransaction(
    context: OrganizationContext,
    sale: LotSale,
    lot: HarvestLot,
    session: ClientSession,
  ): Promise<Types.ObjectId> {
    const ctx = requireOrganizationContext(context);

    const inventoryAccountCode = '1220';
    const revenueAccountCode =
      lot.commodityType === 'honey' ? '4010' : '4000';
    const cogsAccountCode =
      lot.commodityType === 'honey' ? '5010' : '5000';
    const paymentAccountCode =
      sale.paymentStatus === 'paid' ? '1000' : '1100';

    const lines = [
      {
        accountCode: paymentAccountCode,
        debit: sale.totalRevenueUgx,
        memo: `Sale ${sale.saleCode}${sale.buyerName ? ' to ' + sale.buyerName : ''}`,
      },
      {
        accountCode: revenueAccountCode,
        credit: sale.totalRevenueUgx,
        memo: `${sale.quantitySold} ${lot.unit} @ ${sale.unitPriceUgx}`,
      },
      {
        accountCode: cogsAccountCode,
        debit: sale.costBasisUgx,
        memo: `COGS for ${sale.saleCode}`,
      },
      {
        accountCode: inventoryAccountCode,
        credit: sale.costBasisUgx,
        memo: `Inventory reduction for ${sale.saleCode}`,
      },
    ];

    const entry = await this.posting.postInTransaction(
      ctx,
      {
        date: new Date(sale.saleDate),
        description: `Lot sale: ${sale.saleCode} from ${lot.lotCode}`,
        sourceType: 'LotSale',
        sourceId: String(sale._id),
        createdBy: sale.createdBy,
        lines,
      },
      session,
    );

    const updated = await this.sales.updateOne(
      organizationFilter(ctx, { _id: sale._id }),
      { $set: { journalEntryId: entry._id } },
      { session },
    );

    if (updated.matchedCount !== 1) {
      throw new NotFoundException('Sale disappeared during GL posting');
    }

    return entry._id;
  }

  async postGrowerAdvance(
    context: OrganizationContext,
    contract: GrowerContract,
    amount: number,
    actor: string,
  ): Promise<void> {
    const ctx = requireOrganizationContext(context);

    await this.posting.post(ctx, {
      date: new Date(),
      description: `Grower advance: ${contract.contractCode} — ${contract.growerName}`,
      sourceType: 'GrowerAdvance',
      sourceId: `${contract._id}:advance:${Date.now()}`,
      createdBy: actor,
      lines: [
        {
          accountCode: '2000',
          debit: amount,
          memo: `Advance to ${contract.growerName}`,
        },
        { accountCode: '1010', credit: amount, memo: 'Cash advance' },
      ],
    });
  }
}
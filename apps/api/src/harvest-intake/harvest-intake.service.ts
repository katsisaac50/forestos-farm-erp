import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';

import { GrowerContract, HarvestLot, LotSale } from './harvest-intake.schema';
import { HarvestGlService } from './harvest-intake-gl.service';
import {
  OrganizationContext,
  requireOrganizationContext,
} from '../organizations/organization-context';
import {
  organizationDocument,
  organizationFilter,
} from '../organizations/organization-scope';
import { UnitOfWork } from '../common/unit-of-work';
import { IntegrationOutboxService } from '../integration-outbox/integration-outbox.service';
import { Plantation } from '../plantations/plantation.schema';

export type CreateHarvestLotInput = {
  lotCode: string;
  sourceType: 'own_farm' | 'grower';
  blockId: string;
  growerContractId?: string;
  harvestDate: string;
  commodityType: 'timber' | 'honey' | 'other';
  unit: string;
  quantity: number;
  unitCostUgx: number;
  grade?: string;
  qualityNotes?: string;
};

export type CreateSaleInput = {
  lotId: string;
  saleCode: string;
  saleDate: string;
  quantitySold: number;
  unitPriceUgx: number;
  buyerName?: string;
  paymentStatus: 'paid' | 'pending' | 'partial';
};

function validDate(value: string, field: string): Date {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) {
    throw new BadRequestException(`${field} must be a valid date`);
  }
  return date;
}

function finiteNonNegative(value: number, field: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new BadRequestException(`${field} must be a finite number >= 0`);
  }
}

@Injectable()
export class HarvestService {
  constructor(
    @InjectModel(GrowerContract.name)
    private readonly contracts: Model<GrowerContract>,
    @InjectModel(HarvestLot.name)
    private readonly lots: Model<HarvestLot>,
    @InjectModel(Plantation.name)
    private readonly plantations: Model<Plantation>,
    @InjectModel(LotSale.name)
    private readonly sales: Model<LotSale>,
    private readonly gl: HarvestGlService,
    private readonly uow: UnitOfWork,
    private readonly outbox: IntegrationOutboxService,
  ) {}

  async createLot(
    rawContext: OrganizationContext,
    input: CreateHarvestLotInput,
    actor: string,
  ): Promise<HarvestLot> {
    const context = requireOrganizationContext(rawContext);

    if (!input || !input.lotCode || !input.blockId || !input.unit) {
      throw new BadRequestException('lotCode, blockId and unit are required');
    }
    if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
      throw new BadRequestException('quantity must be a finite number > 0');
    }
    finiteNonNegative(input.unitCostUgx, 'unitCostUgx');

    if (!['own_farm', 'grower'].includes(input.sourceType)) {
      throw new BadRequestException('sourceType must be own_farm or grower');
    }
    if (!['timber', 'honey', 'other'].includes(input.commodityType)) {
      throw new BadRequestException('Unsupported commodityType');
    }

    const harvestDate = validDate(input.harvestDate, 'harvestDate');

    return this.uow.run(async (session: ClientSession) => {
      let contract: GrowerContract | null = null;

          if (input.sourceType === 'own_farm') {
        const block = await this.plantations
          .findOne(
            organizationFilter(context, { blockId: input.blockId }),
          )
          .session(session)
          .lean();

        if (!block) {
          throw new NotFoundException(
            `Plantation block "${input.blockId}" was not found in this organisation`,
          );
        }
      }

      if (input.sourceType === 'grower') {
        if (
          !input.growerContractId ||
          !Types.ObjectId.isValid(input.growerContractId)
        ) {
          throw new BadRequestException(
            'A valid growerContractId is required for grower source',
          );
        }

        contract = await this.contracts
          .findOne(
            organizationFilter(context, { _id: input.growerContractId }),
          )
          .session(session);

        if (!contract) {
          throw new NotFoundException('Grower contract not found');
        }
        if (contract.status !== 'active') {
          throw new BadRequestException(
            `Contract ${contract.contractCode} is ${contract.status}, not active`,
          );
        }
      }

      const [created] = await this.lots.create(
        [
          organizationDocument(context, {
            lotCode: input.lotCode,
            sourceType: input.sourceType,
            blockId: input.blockId,
            growerContractId: contract?._id,
            harvestDate,
            commodityType: input.commodityType,
            unit: input.unit,
            quantity: input.quantity,
            originalQuantity: input.quantity,
            unitCostUgx: input.unitCostUgx,
            grade: input.grade,
            qualityNotes: input.qualityNotes,
            status: 'in_stock',
            createdBy: actor,
          }),
        ],
        { session },
      );

      const lot = created.toObject() as HarvestLot;
      const journalEntryId =
        input.sourceType === 'own_farm'
          ? await this.gl.postOwnFarmHarvestInTransaction(
              context,
              lot,
              session,
            )
          : await this.gl.postGrowerHarvestInTransaction(
              context,
              lot,
              session,
            );

      created.journalEntryId = journalEntryId;

      const eventId = `harvest-lot:${String(lot._id)}:created`;
      await this.outbox.enqueue(
        context,
        {
          eventId,
          eventType: 'harvest.lot.created',
          schemaVersion: 1,
          aggregateType: 'HarvestLot',
          aggregateId: String(lot._id),
          sourceModule: 'harvest-intake',
          sourceRecordId: String(lot._id),
          correlationId: `harvest-lot:${String(lot._id)}`,
          occurredAt: harvestDate,
          payload: {
            lotId: String(lot._id),
            lotCode: lot.lotCode,
            sourceType: lot.sourceType,
            blockId: lot.blockId,
            growerContractId: lot.growerContractId
              ? String(lot.growerContractId)
              : null,
            harvestDate: harvestDate.toISOString(),
            commodityType: lot.commodityType,
            unit: lot.unit,
            quantity: lot.quantity,
            unitCostUgx: lot.unitCostUgx,
            journalEntryId: String(journalEntryId),
          },
        },
        session,
      );

      return created.toObject() as HarvestLot;
    });
  }

  async createSale(
    rawContext: OrganizationContext,
    input: CreateSaleInput,
    actor: string,
  ): Promise<LotSale> {
    const context = requireOrganizationContext(rawContext);

    if (!input || !input.saleCode) {
      throw new BadRequestException('saleCode is required');
    }
    if (!Types.ObjectId.isValid(input.lotId)) {
      throw new BadRequestException('lotId must be a valid ID');
    }
    if (!Number.isFinite(input.quantitySold) || input.quantitySold <= 0) {
      throw new BadRequestException('quantitySold must be a finite number > 0');
    }
    finiteNonNegative(input.unitPriceUgx, 'unitPriceUgx');

    if (!['paid', 'pending', 'partial'].includes(input.paymentStatus)) {
      throw new BadRequestException('Unsupported paymentStatus');
    }

    const saleDate = validDate(input.saleDate, 'saleDate');

    return this.uow.run(async (session: ClientSession) => {
      const lot = await this.lots
        .findOne(organizationFilter(context, { _id: input.lotId }))
        .session(session);

      if (!lot) {
        throw new NotFoundException('Lot not found');
      }
      if (!['in_stock', 'partially_sold'].includes(lot.status)) {
        throw new ConflictException('This lot is not available for sale');
      }
      if (lot.quantity < input.quantitySold) {
        throw new BadRequestException(
          `Only ${lot.quantity} ${lot.unit} available, cannot sell ${input.quantitySold}`,
        );
      }

      const totalRevenue = input.quantitySold * input.unitPriceUgx;
      const costBasis = input.quantitySold * lot.unitCostUgx;
      const grossMargin = totalRevenue - costBasis;

      if (
        !Number.isFinite(totalRevenue) ||
        !Number.isFinite(costBasis) ||
        !Number.isFinite(grossMargin)
      ) {
        throw new BadRequestException('Sale totals exceed supported numeric range');
      }

      // Atomic tenant-scoped stock decrement. A competing sale cannot
      // decrement this lot below zero.
      const decrement = await this.lots.updateOne(
        organizationFilter(context, {
          _id: lot._id,
          quantity: { $gte: input.quantitySold },
          status: { $in: ['in_stock', 'partially_sold'] },
        }),
        { $inc: { quantity: -input.quantitySold } },
        { session },
      );

      if (decrement.matchedCount !== 1) {
        throw new ConflictException(
          'Lot stock changed during this sale. Refresh the lot and retry.',
        );
      }

      const updatedLot = await this.lots
        .findOne(organizationFilter(context, { _id: lot._id }))
        .session(session);

      if (!updatedLot) {
        throw new NotFoundException('Lot not found after stock adjustment');
      }

      const newStatus =
        updatedLot.quantity <= 0 ? 'sold_out' : 'partially_sold';

      const statusUpdate = await this.lots.updateOne(
        organizationFilter(context, { _id: lot._id }),
        { $set: { status: newStatus } },
        { session },
      );

      if (statusUpdate.matchedCount !== 1) {
        throw new ConflictException('Unable to update the lot stock status');
      }

      const [created] = await this.sales.create(
        [
          organizationDocument(context, {
            lotId: lot._id,
            saleCode: input.saleCode,
            saleDate,
            quantitySold: input.quantitySold,
            unitPriceUgx: input.unitPriceUgx,
            totalRevenueUgx: totalRevenue,
            costBasisUgx: costBasis,
            grossMarginUgx: grossMargin,
            buyerName: input.buyerName,
            paymentStatus: input.paymentStatus,
            createdBy: actor,
          }),
        ],
        { session },
      );

      const sale = created.toObject() as LotSale;
      const journalEntryId = await this.gl.postSaleInTransaction(
        context,
        sale,
        lot.toObject() as HarvestLot,
        session,
      );

      created.journalEntryId = journalEntryId;

      const eventId = `lot-sale:${String(sale._id)}:created`;
      await this.outbox.enqueue(
        context,
        {
          eventId,
          eventType: 'harvest.sale.created',
          schemaVersion: 1,
          aggregateType: 'LotSale',
          aggregateId: String(sale._id),
          sourceModule: 'harvest-intake',
          sourceRecordId: String(sale._id),
          correlationId: `lot-sale:${String(sale._id)}`,
          occurredAt: saleDate,
          payload: {
            saleId: String(sale._id),
            saleCode: sale.saleCode,
            lotId: String(lot._id),
            lotCode: lot.lotCode,
            saleDate: saleDate.toISOString(),
            quantitySold: sale.quantitySold,
            unitPriceUgx: sale.unitPriceUgx,
            totalRevenueUgx: sale.totalRevenueUgx,
            costBasisUgx: sale.costBasisUgx,
            grossMarginUgx: sale.grossMarginUgx,
            paymentStatus: sale.paymentStatus,
            journalEntryId: String(journalEntryId),
          },
        },
        session,
      );

      return created.toObject() as LotSale;
    });
  }

  async listLots(rawContext: OrganizationContext): Promise<HarvestLot[]> {
    const context = requireOrganizationContext(rawContext);
    return this.lots
      .find(organizationFilter(context))
      .sort({ harvestDate: -1 })
      .lean();
  }

  async listSales(rawContext: OrganizationContext): Promise<LotSale[]> {
    const context = requireOrganizationContext(rawContext);
    return this.sales
      .find(organizationFilter(context))
      .sort({ saleDate: -1 })
      .lean();
  }

  async listContracts(
    rawContext: OrganizationContext,
  ): Promise<GrowerContract[]> {
    const context = requireOrganizationContext(rawContext);
    return this.contracts
      .find(organizationFilter(context))
      .sort({ startDate: -1 })
      .lean();
  }

  async createContract(
    rawContext: OrganizationContext,
    input: Partial<GrowerContract>,
    actor: string,
  ): Promise<GrowerContract> {
    const context = requireOrganizationContext(rawContext);
    const created = await this.contracts.create(
      organizationDocument(context, { ...input, createdBy: actor }),
    );
    return created.toObject();
  }
}
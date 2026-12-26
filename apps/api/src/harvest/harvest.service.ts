import { BadRequestException, Injectable, ConflictException, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { UnitOfWork } from '../common/unit-of-work';
import { OrganizationContext, requireOrganizationContext } from '../organizations/organization-context';
import { organizationFilter } from '../organizations/organization-scope';
import { HarvestPlan, TimberQuote, HarvestCost } from './harvest.schema';
import { Plantation } from '../plantations/plantation.schema';

const volumeUnits = ['m3', 'tonne', 'piece', 'cord', 'other'];

@Injectable()
export class HarvestService {
  constructor(
    @InjectModel(HarvestPlan.name) private plans: Model<HarvestPlan>,
    @InjectModel(TimberQuote.name) private quotes: Model<TimberQuote>,
    @InjectModel(HarvestCost.name) private costs: Model<HarvestCost>,
    @InjectModel(Plantation.name) private plantations: Model<Plantation>,
    private audit: AuditService,
    private readonly uow: UnitOfWork,
  ) {}

  private actorEmail(user: any): string {
    const email = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
    if (!email) throw new BadRequestException('Authenticated actor email is required');
    return email;
  }

  private safeDto(dto: any): Record<string, any> {
    const safe = { ...(dto || {}) };
    delete safe.organizationId;
    delete safe.createdBy;
    return safe;
  }

  listPlans(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    return this.plans.find(organizationFilter(context))
      .sort({ proposedStartDate: 1 })
      .lean();
  }

  async createPlan(dto: any, user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);
    const safeDto = this.safeDto(dto);

    if (!safeDto.planName || !safeDto.blockId || !safeDto.proposedStartDate) {
      throw new BadRequestException('planName, blockId and proposedStartDate are required');
    }

    if (safeDto.expectedVolume !== undefined && Number(safeDto.expectedVolume) < 0) {
      throw new BadRequestException('expectedVolume cannot be negative');
    }

    if (
      safeDto.expectedVolume !== undefined &&
      safeDto.expectedVolume !== '' &&
      safeDto.expectedVolume !== null &&
      (!safeDto.volumeUnit || !safeDto.volumeSource)
    ) {
      throw new BadRequestException('If volume is entered, provide its unit and measurement/source method.');
    }

    return this.uow.run(async (session: ClientSession) => {

      const block = await this.plantations
  .findOne(
    organizationFilter(context, {
      blockId: String(safeDto.blockId).trim(),
    }),
  )
  .session(session)
  .lean();

if (!block) {
  throw new NotFoundException(
    `Plantation block "${safeDto.blockId}" was not found in this organisation`,
  );
}

      const [row]: any[] = await this.plans.create([{
        ...safeDto,
        organizationId: context.organizationId,
        expectedVolume: safeDto.expectedVolume === '' || safeDto.expectedVolume == null
          ? undefined
          : Number(safeDto.expectedVolume),
        createdBy: actorEmail,
      }], { session });

      await this.audit.recordForTenant(
        { tenantId: context.organizationId, actorEmail },
        'created',
        'harvest_plan',
        String(row._id),
        `Created harvest plan ${row.planName}`,
        { organizationId: context.organizationId },
        session,
      );

      return row;
    });
  }

  async updatePlan(id: string, dto: any, user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);
    const safeDto = this.safeDto(dto);

    if (
      safeDto.expectedVolume !== undefined &&
      safeDto.expectedVolume !== null &&
      safeDto.expectedVolume !== '' &&
      Number(safeDto.expectedVolume) < 0
    ) {
      throw new BadRequestException('expectedVolume cannot be negative');
    }

    if (
      safeDto.expectedVolume !== undefined &&
      safeDto.expectedVolume !== null &&
      safeDto.expectedVolume !== '' &&
      (!safeDto.volumeUnit || !safeDto.volumeSource)
    ) {
      throw new BadRequestException('If volume is entered, provide its unit and measurement/source method.');
    }

    if (safeDto.expectedVolume === '') {
      safeDto.expectedVolume = undefined;
    } else if (safeDto.expectedVolume !== undefined && safeDto.expectedVolume !== null) {
      safeDto.expectedVolume = Number(safeDto.expectedVolume);
    }

    return this.uow.run(async (session: ClientSession) => {
  const existing: any = await this.plans.findOne(
    organizationFilter(context, { _id: id }),
  ).session(session).lean();

  if (!existing) {
    throw new NotFoundException('Harvest plan not found');
  }

  if (
    safeDto.blockId !== undefined &&
    String(safeDto.blockId).trim() !== String(existing.blockId).trim()
  ) {
    throw new ConflictException(
      'A harvest plan block cannot be changed through an ordinary update. Use a controlled block reassignment process.',
    );
  }

  // The canonical block association is immutable here.
  delete safeDto.blockId;

  const row: any = await this.plans.findOneAndUpdate(
    organizationFilter(context, {
      _id: id,
      blockId: existing.blockId,
    }),
    safeDto,
    { new: true, runValidators: true, session },
  ).lean();

  if (!row) {
    throw new ConflictException(
      'The harvest plan changed concurrently. Reload it and try again.',
    );
  }

  await this.audit.recordForTenant(
    { tenantId: context.organizationId, actorEmail },
    'updated',
    'harvest_plan',
    String(row._id),
    `Updated harvest plan ${row.planName}`,
    {
      organizationId: context.organizationId,
      fields: Object.keys(safeDto),
    },
    session,
  );

  return row;
    });
  }

  listQuotes(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    return this.quotes.find(organizationFilter(context))
      .sort({ quoteDate: -1 })
      .lean();
  }

  async createQuote(dto: any, user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);
    const safeDto = this.safeDto(dto);

    if (
      !safeDto.buyerName ||
      !safeDto.productSpecification ||
      !safeDto.unit ||
      !safeDto.quoteDate ||
      safeDto.pricePerUnit === undefined
    ) {
      throw new BadRequestException('Buyer, product specification, unit, quote date and price are required');
    }

    if (!volumeUnits.includes(safeDto.unit) || Number(safeDto.pricePerUnit) < 0) {
      throw new BadRequestException('Check quote unit and non-negative price.');
    }

    return this.uow.run(async (session: ClientSession) => {
      const [row]: any[] = await this.quotes.create([{
        ...safeDto,
        organizationId: context.organizationId,
        pricePerUnit: Number(safeDto.pricePerUnit),
        transportIncluded: Boolean(safeDto.transportIncluded),
        createdBy: actorEmail,
      }], { session });

      await this.audit.recordForTenant(
        { tenantId: context.organizationId, actorEmail },
        'created',
        'timber_quote',
        String(row._id),
        `Recorded buyer quote from ${row.buyerName}`,
        { organizationId: context.organizationId },
        session,
      );

      return row;
    });
  }

  listCosts(planId: string | undefined, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const filters = planId ? { planId } : {};

    return this.costs.find(organizationFilter(context, filters))
      .sort({ date: -1 })
      .lean();
  }

  async createCost(dto: any, user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);
    const safeDto = this.safeDto(dto);

    if (!safeDto.planId || !safeDto.category || safeDto.amountUgx === undefined || !safeDto.date) {
      throw new BadRequestException('planId, category, amountUgx and date are required');
    }

    return this.uow.run(async (session: ClientSession) => {
      const plan = await this.plans.findOne(
        organizationFilter(context, { _id: safeDto.planId }),
      ).session(session).lean();

      if (!plan) throw new NotFoundException('Harvest plan not found');

      if (Number(safeDto.amountUgx) < 0) {
        throw new BadRequestException('Cost cannot be negative');
      }

      const [row]: any[] = await this.costs.create([{
        ...safeDto,
        organizationId: context.organizationId,
        amountUgx: Number(safeDto.amountUgx),
        createdBy: actorEmail,
      }], { session });

      await this.audit.recordForTenant(
        { tenantId: context.organizationId, actorEmail },
        'created',
        'harvest_cost',
        String(row._id),
        `Recorded ${safeDto.category} planning cost`,
        {
          organizationId: context.organizationId,
          planId: safeDto.planId,
          amountUgx: Number(safeDto.amountUgx),
        },
        session,
      );

      return row;
    });
  }

  async scenario(planId: string, quoteId: string | undefined, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);

    const plan: any = await this.plans.findOne(
      organizationFilter(context, { _id: planId }),
    ).lean();

    if (!plan) throw new NotFoundException('Harvest plan not found');

    const costs: any[] = await this.costs.find(
      organizationFilter(context, { planId }),
    ).lean();

    const totalCosts = costs.reduce((sum, cost) => sum + Number(cost.amountUgx || 0), 0);

    let quote: any = null;

    if (quoteId) {
      quote = await this.quotes.findOne(
        organizationFilter(context, { _id: quoteId }),
      ).lean();

      if (!quote) throw new NotFoundException('Timber quote not found');
    }

    const compatible = Boolean(
      quote &&
      plan.expectedVolume !== undefined &&
      plan.volumeUnit === quote.unit
    );

    const gross = compatible
      ? Number(plan.expectedVolume) * Number(quote.pricePerUnit)
      : null;

    return {
      plan: {
        id: String(plan._id),
        planName: plan.planName,
        blockId: plan.blockId,
        status: plan.status,
        readinessStatus: plan.readinessStatus,
      },
      quote: quote
        ? {
            id: String(quote._id),
            buyerName: quote.buyerName,
            unit: quote.unit,
            pricePerUnit: quote.pricePerUnit,
            quoteDate: quote.quoteDate,
            expiryDate: quote.expiryDate,
            transportIncluded: quote.transportIncluded,
          }
        : null,
      expectedVolume: plan.expectedVolume ?? null,
      volumeUnit: plan.volumeUnit ?? null,
      grossProceedsUgx: gross,
      plannedCostsUgx: totalCosts,
      estimatedMarginUgx: gross === null ? null : gross - totalCosts,
      costs: costs.map((cost) => ({
        category: cost.category,
        amountUgx: cost.amountUgx,
        date: cost.date,
        description: cost.description,
      })),
      assumptions: [
        'Volume is user-entered; ForestOS does not infer saleable volume from height or DBH.',
        'Scenario is arithmetic, not a forecast or guaranteed sale price.',
        'Costs are planning records and are not automatically posted to the finance ledger.',
        'Only compare matching volume units and product specifications. Verify quote validity, quality, measurement, transport, taxes, permits and fees.',
      ],
      compatibleUnits: compatible,
    };
  }
}
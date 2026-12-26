import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { RegenerationPlan, RegenerationCost, SurvivalCheck } from './regeneration.schema';
import { RegenerationGlService } from './regeneration-gl.service';
import { OrganizationContext, requireOrganizationContext } from '../organizations/organization-context';
import { UnitOfWork } from '../common/unit-of-work';
import { Plantation } from '../plantations/plantation.schema';
import {
  organizationDocument,
  organizationFilter,
} from '../organizations/organization-scope';

const PLAN_EDITABLE_FIELDS = [
  'planName',
  'method',
  'plannedStartDate',
  'targetCompletionDate',
  'status',
  'targetSeedlings',
  'nurseryStockAvailable',
  'targetAreaAcres',
  'spacingOrLayout',
  'seedlingSource',
  'speciesOrClone',
  'methodRationale',
  'sitePreparationPlan',
  'fireProtectionPlan',
  'grazingProtectionPlan',
  'notes',
] as const;

function validDate(value: unknown, field: string): Date {
  const date = new Date(String(value ?? ''));

  if (!value || Number.isNaN(date.getTime())) {
    throw new BadRequestException(`${field} must be a valid date`);
  }

  return date;
}

function finiteNonNegative(value: unknown, field: string): number {
  const number = Number(value);

  if (!Number.isFinite(number) || number < 0) {
    throw new BadRequestException(`${field} must be a finite number >= 0`);
  }

  return number;
}

function optionalNumber(value: unknown, field: string): number | undefined {
  if (value === '' || value == null) return undefined;
  return finiteNonNegative(value, field);
}

@Injectable()
export class RegenerationService {

  constructor(
    @InjectModel(RegenerationPlan.name) private plans: Model<RegenerationPlan>,
    @InjectModel(RegenerationCost.name) private costs: Model<RegenerationCost>,
    @InjectModel(SurvivalCheck.name) private checks: Model<SurvivalCheck>,
    @InjectModel(Plantation.name)
    private readonly plantations: Model<Plantation>,
    private readonly unitOfWork: UnitOfWork,
    private audit: AuditService,
    private readonly gl: RegenerationGlService,
  ) {}

  async listPlans(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    return this.plans.find({ organizationId: context.organizationId }).sort({ plannedStartDate: -1 }).lean();
  }

  async createPlan(dto: any, user: any, rawContext: OrganizationContext) {
  const context = requireOrganizationContext(rawContext);

  if (
  !dto ||
  typeof dto.planName !== 'string' ||
  !dto.planName.trim() ||
  typeof dto.blockId !== 'string' ||
  !dto.blockId.trim() ||
  typeof dto.method !== 'string' ||
  !dto.method.trim() ||
  !dto.plannedStartDate
) {
  throw new BadRequestException(
    'Plan name, block, method and planned start date are required.',
  );
}

  validDate(dto.plannedStartDate, 'plannedStartDate');

  if (dto.targetCompletionDate) {
    validDate(dto.targetCompletionDate, 'targetCompletionDate');
  }


  const plantation = await this.plantations
    .findOne(organizationFilter(context, {
      blockId: dto.blockId.trim(),
    }))
    .lean();

  if (!plantation) {
    throw new NotFoundException(
      `Plantation block "${dto.blockId}" was not found in this organisation`,
    );
  }

  const row: any = await this.plans.create(
    organizationDocument(context, {
      planName: dto.planName.trim(),
      blockId: plantation.blockId,
      method: dto.method,
      plannedStartDate: dto.plannedStartDate,
      targetCompletionDate: dto.targetCompletionDate,
      status: dto.status ?? 'draft',
      targetSeedlings: optionalNumber(dto.targetSeedlings, 'targetSeedlings'),
      nurseryStockAvailable: optionalNumber(
        dto.nurseryStockAvailable,
        'nurseryStockAvailable',
      ),
      targetAreaAcres: optionalNumber(dto.targetAreaAcres, 'targetAreaAcres'),
      spacingOrLayout: dto.spacingOrLayout,
      seedlingSource: dto.seedlingSource,
      speciesOrClone: dto.speciesOrClone,
      methodRationale: dto.methodRationale,
      sitePreparationPlan: dto.sitePreparationPlan,
      fireProtectionPlan: dto.fireProtectionPlan,
      grazingProtectionPlan: dto.grazingProtectionPlan,
      notes: dto.notes,
      createdBy: user.email,
    }),
  );

  await this.audit.record(
    user.email,
    'created',
    'regeneration_plan',
    String(row._id),
    `Created regeneration plan ${row.planName}`,
  );

  return row;
}

  async updatePlan(
  id: string,
  dto: any,
  user: any,
  rawContext: OrganizationContext,
) {
  const context = requireOrganizationContext(rawContext);

  if (!Types.ObjectId.isValid(id)) {
    throw new BadRequestException('Invalid regeneration plan ID');
  }

  const existing = await this.plans
    .findOne(organizationFilter(context, { _id: id }))
    .lean();

  if (!existing) {
    throw new NotFoundException('Regeneration plan not found');
  }

  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
  throw new BadRequestException('A valid update payload is required');
  }

  if (
    dto.blockId !== undefined &&
    String(dto.blockId).trim() !== existing.blockId
  ) {
    throw new ConflictException(
      'Regeneration plan block identity cannot be changed through ordinary updates.',
    );
  }

  const protectedFields = ['organizationId', 'createdBy', '_id'];

  for (const field of protectedFields) {
    if (Object.prototype.hasOwnProperty.call(dto, field)) {
      throw new BadRequestException(`${field} cannot be changed`);
    }
  }

  const safeDto: Record<string, unknown> = {};

  for (const field of PLAN_EDITABLE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(dto, field)) {
      safeDto[field] = dto[field];
    }
  }

  if (Object.keys(safeDto).length === 0) {
    throw new BadRequestException('No editable fields supplied');
  }

  if (safeDto.plannedStartDate !== undefined) {
    validDate(safeDto.plannedStartDate, 'plannedStartDate');
  }

  if (safeDto.targetCompletionDate) {
    validDate(safeDto.targetCompletionDate, 'targetCompletionDate');
  }

  for (const field of [
    'targetSeedlings',
    'nurseryStockAvailable',
    'targetAreaAcres',
  ]) {
    if (safeDto[field] !== undefined) {
      safeDto[field] = optionalNumber(safeDto[field], field);
    }
  }

  const row: any = await this.plans.findOneAndUpdate(
    organizationFilter(context, {
      _id: id,
      blockId: existing.blockId,
    }),
    { $set: safeDto },
    { new: true, runValidators: true },
  ).lean();

  if (!row) {
    throw new ConflictException(
      'Regeneration plan changed during the update. Refresh and retry.',
    );
  }

  await this.audit.record(
    user.email,
    'updated',
    'regeneration_plan',
    String(row._id),
    `Updated regeneration plan ${row.planName}`,
    { fields: Object.keys(safeDto) },
  );

  return row;
}

  async listCosts(rawContext: OrganizationContext, planId?: string) {
  const context = requireOrganizationContext(rawContext);

  if (planId) {
    if (!Types.ObjectId.isValid(planId)) {
      throw new BadRequestException('Invalid regeneration plan ID');
    }

    const plan = await this.plans
      .findOne(organizationFilter(context, { _id: planId }))
      .select({ _id: 1 })
      .lean();

    if (!plan) {
      throw new NotFoundException('Regeneration plan not found');
    }
  }

  return this.costs
    .find(
      organizationFilter(context, planId ? { planId } : {}),
    )
    .sort({ date: -1 })
    .lean();
}

  async createCost(dto: any, user: any, rawContext: OrganizationContext) {
  const context = requireOrganizationContext(rawContext);

  if (!Types.ObjectId.isValid(dto?.planId)) {
    throw new BadRequestException('A valid regeneration plan ID is required');
  }

  if (typeof dto?.category !== 'string' || !dto.category.trim()) {
  throw new BadRequestException('Cost category is required');
}

  const amountUgx = finiteNonNegative(dto.amountUgx, 'amountUgx');
  const date = validDate(dto.date, 'date');

  const row: any = await this.unitOfWork.run(
    async (session: ClientSession) => {
      const plan = await this.plans
        .findOne(organizationFilter(context, { _id: dto.planId }))
        .session(session)
        .lean();

      if (!plan) {
        throw new NotFoundException('Regeneration plan not found');
      }

      const [created] = await this.costs.create(
        [
          organizationDocument(context, {
            planId: String(plan._id),
            category: dto.category.trim(),
            amountUgx,
            date: date.toISOString(),
            description: dto.description,
            supplierOrReference: dto.supplierOrReference,
            createdBy: user.email,
          }),
        ],
        { session },
      );

      if (amountUgx > 0) {
        const journalEntryId = await this.gl.postCostInTransaction(
          context,
          created.toObject(),
          plan,
          session,
        );

        if (!journalEntryId) {
          throw new ConflictException(
            'A positive regeneration cost did not produce a journal entry.',
          );
        }

        const update = await this.costs.updateOne(
          organizationFilter(context, { _id: created._id }),
          { $set: { journalEntryId } },
          { session },
        );

        if (update.matchedCount !== 1) {
          throw new NotFoundException(
            'Regeneration cost disappeared during GL posting.',
          );
        }

        created.journalEntryId = journalEntryId;
      }

      return created.toObject();
    },
  );

  await this.audit.record(
    user.email,
    'created',
    'regeneration_cost',
    String(row._id),
    `Recorded regeneration cost ${dto.category}`,
    {
      planId: dto.planId,
      amountUgx,
      journalEntryId: row.journalEntryId
        ? String(row.journalEntryId)
        : null,
    },
  );

  return row;
}

  async listChecks(rawContext: OrganizationContext, planId?: string) {
  const context = requireOrganizationContext(rawContext);

  if (planId) {
    if (!Types.ObjectId.isValid(planId)) {
      throw new BadRequestException('Invalid regeneration plan ID');
    }

    const plan = await this.plans
      .findOne(organizationFilter(context, { _id: planId }))
      .select({ _id: 1 })
      .lean();

    if (!plan) {
      throw new NotFoundException('Regeneration plan not found');
    }
  }

  return this.checks
    .find(
      organizationFilter(context, planId ? { planId } : {}),
    )
    .sort({ checkDate: -1 })
    .lean();
}

  async createCheck(
  dto: any,
  user: any,
  rawContext: OrganizationContext,
) {
  const context = requireOrganizationContext(rawContext);

  if (!dto || !Types.ObjectId.isValid(dto.planId)) {
    throw new BadRequestException('A valid regeneration plan ID is required');
  }

  if (!dto.checkDate) {
    throw new BadRequestException('Check date is required');
  }

  const checkDate = validDate(dto.checkDate, 'checkDate');

  const sampleSize = Number(dto.sampleSize);
  const liveCount = Number(dto.liveCount);
  const dead = Number(dto.deadOrMissingCount);

  if (
    ![sampleSize, liveCount, dead].every(Number.isFinite) ||
    sampleSize <= 0 ||
    liveCount < 0 ||
    dead < 0 ||
    !Number.isInteger(sampleSize) ||
    !Number.isInteger(liveCount) ||
    !Number.isInteger(dead) ||
    liveCount + dead !== sampleSize
  ) {
    throw new BadRequestException(
      'Counts must be whole non-negative numbers, sample size must be positive, and live + dead/missing must equal sample size.',
    );
  }

  const plan = await this.plans
    .findOne(organizationFilter(context, { _id: dto.planId }))
    .lean();

  if (!plan) {
    throw new NotFoundException('Regeneration plan not found');
  }

  const row: any = await this.checks.create(
    organizationDocument(context, {
      planId: String(plan._id),
      checkDate: checkDate.toISOString(),
      sampleSize,
      liveCount,
      deadOrMissingCount: dead,
      sampleMethod: dto.sampleMethod,
      replacementAction: dto.replacementAction,
      findings: dto.findings,
      recordedBy: user.email,
    }),
  );

  await this.audit.record(
    user.email,
    'created',
    'survival_check',
    String(row._id),
    'Recorded regeneration survival check',
    {
      planId: String(plan._id),
      sampleSize,
      liveCount,
      deadOrMissingCount: dead,
    },
  );

  return row;
}

  async dashboard(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const plans: any[] = await this.plans.find(organizationFilter(context, {})).lean();
    const costs: any[] = await this.costs.find(organizationFilter(context, {})).lean();
    const checks: any[] = await this.checks.find(organizationFilter(context, {})).sort({ checkDate: 1 }).lean();
    const planRows = plans.map(p => {
      const pc = costs.filter(c => String(c.planId) === String(p._id));
      const ch = checks.filter(c => String(c.planId) === String(p._id));
      const latest = ch[ch.length - 1];
      return {
        ...p,
        recordedCostsUgx: pc.reduce((s,c) => s + Number(c.amountUgx || 0),0),
        costRecordCount: pc.length,
        survivalCheckCount: ch.length,
        latestSurvivalCheck: latest ? {
          checkDate: latest.checkDate,
          sampleSize: latest.sampleSize,
          liveCount: latest.liveCount,
          deadOrMissingCount: latest.deadOrMissingCount,
          survivalPercent: latest.sampleSize ? latest.liveCount / latest.sampleSize * 100 : null,
          replacementAction: latest.replacementAction,
        } : null,
        seedlingsShortfall: p.targetSeedlings != null && p.nurseryStockAvailable != null
          ? Math.max(0, Number(p.targetSeedlings) - Number(p.nurseryStockAvailable))
          : null,
      };
    });
    return { generatedAt: new Date().toISOString(), plans: planRows };
  }
}

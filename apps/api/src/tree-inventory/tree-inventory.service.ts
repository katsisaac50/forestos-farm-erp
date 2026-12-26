import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClientSession, Model, Types } from 'mongoose';
import { InjectModel } from '@nestjs/mongoose';

import { AuditService } from '../audit/audit.service';
import { UnitOfWork } from '../common/unit-of-work';
import {
  OrganizationContext,
  requireOrganizationContext,
} from '../organizations/organization-context';
import {
  organizationFilter,
} from '../organizations/organization-scope';
import { Plantation } from '../plantations/plantation.schema';

import {
  PlantationRow,
  PlantationRowSequence,
  PlantingCohort,
  CensusCampaign,
  CensusRow,
  InventorySnapshot,
  SamplePlot,
  PlotMeasurement,
  MortalityObservation,
  ReplantingEvent,
} from './tree-inventory.schema';

import {
  CreatePlantationRowDto,
  CreatePlantingCohortDto,
  CreateCensusCampaignDto,
  RejectCensusCampaignDto,
  CreateCensusRowDto,
  CreateSamplePlotDto,
  CreatePlotMeasurementDto,
  CreateMortalityObservationDto,
  CreateReplantingEventDto,
} from './tree-inventory.dto';

@Injectable()
export class TreeInventoryService {
  constructor(
    @InjectModel(PlantationRow.name)
    private readonly plantationRows: Model<PlantationRow>,

    @InjectModel(PlantationRowSequence.name)
    private readonly plantationRowSequences: Model<PlantationRowSequence>,

    @InjectModel(Plantation.name)
    private readonly plantations: Model<Plantation>,

    @InjectModel(PlantingCohort.name)
    private readonly cohorts: Model<PlantingCohort>,

    @InjectModel(CensusCampaign.name)
    private readonly campaigns: Model<CensusCampaign>,

    @InjectModel(CensusRow.name)
    private readonly censusRows: Model<CensusRow>,

    @InjectModel(InventorySnapshot.name)
    private readonly inventorySnapshots: Model<InventorySnapshot>,

    @InjectModel(SamplePlot.name)
    private readonly samplePlots: Model<SamplePlot>,

    @InjectModel(PlotMeasurement.name)
    private readonly plotMeasurements: Model<PlotMeasurement>,

    @InjectModel(MortalityObservation.name)
    private readonly mortalityObservations: Model<MortalityObservation>,

    @InjectModel(ReplantingEvent.name)
    private readonly replantingEvents: Model<ReplantingEvent>,

    private readonly audit: AuditService,
    private readonly uow: UnitOfWork,
  ) {}

  private actorEmail(user: any): string {
    const email =
      typeof user?.email === 'string'
        ? user.email.trim().toLowerCase()
        : '';

    if (!email) {
      throw new BadRequestException(
        'Authenticated actor email is required',
      );
    }

    return email;
  }

  private cleanText(value: string, field: string): string {
    const cleaned = typeof value === 'string' ? value.trim() : '';

    if (!cleaned) {
      throw new BadRequestException(`${field} is required`);
    }

    return cleaned;
  }

  private async assertBlockExists(
    context: OrganizationContext,
    blockId: string,
    session?: ClientSession,
  ): Promise<void> {
    const safeBlockId = this.cleanText(blockId, 'Block ID');

    let query = this.plantations.exists(
      organizationFilter(context, { blockId: safeBlockId }),
    );

    if (session) query = query.session(session);

    const exists = await query;

    if (!exists) {
      throw new NotFoundException(
        `Plantation block "${safeBlockId}" was not found in this organisation`,
      );
    }
  }

  private async assertBlocksExist(
    context: OrganizationContext,
    blockIds: string[],
    session: ClientSession,
  ): Promise<void> {
    const ids = [...new Set(
      blockIds.map((id) => this.cleanText(id, 'Block ID')),
    )];

    if (ids.length !== blockIds.length) {
      throw new BadRequestException(
        'Campaign contains duplicate or invalid block IDs',
      );
    }

    const found = await this.plantations
      .find(organizationFilter(context, { blockId: { $in: ids } }))
      .select({ blockId: 1 })
      .session(session)
      .lean();

    const foundIds = new Set(found.map((item: any) => item.blockId));
    const missing = ids.filter((id) => !foundIds.has(id));

    if (missing.length) {
      throw new NotFoundException(
        `These plantation blocks do not exist in this organisation: ${missing.join(', ')}`,
      );
    }
  }

  private async writeAudit(
    context: OrganizationContext,
    actorEmail: string,
    action: string,
    entityType: string,
    entityId: string,
    summary: string,
    metadata: Record<string, unknown>,
    session: ClientSession,
  ): Promise<void> {
    await this.audit.recordForTenant(
      {
        tenantId: context.organizationId,
        actorEmail,
      },
      action,
      entityType,
      entityId,
      summary,
      metadata,
      session,
    );
  }

  // ---------------------------------------------------------------------------
  // PLANTING COHORTS
  // ---------------------------------------------------------------------------

  listCohorts(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);

    return this.cohorts
      .find(organizationFilter(context))
      .sort({ plantingDate: -1, cohortCode: 1 })
      .lean();
  }

  async createCohort(
    dto: CreatePlantingCohortDto,
    user: any,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);

    const blockId = this.cleanText(dto.blockId, 'Block ID');
    const cohortCode = this.cleanText(dto.cohortCode, 'Cohort code');
    const species = this.cleanText(dto.species, 'Species');
    const cloneOrProvenance = this.cleanText(
      dto.cloneOrProvenance,
      'Clone or provenance',
    );

    if (
      dto.plannedTrees !== undefined &&
      dto.plannedTrees < dto.plantedTrees
    ) {
      throw new BadRequestException(
        'Planned trees cannot be fewer than the actual planted trees',
      );
    }

    return this.uow.run(async (session) => {
      await this.assertBlockExists(context, blockId, session);

      const [row] = await this.cohorts.create(
        [{
          organizationId: context.organizationId,
          blockId,
          cohortCode,
          plantingDate: new Date(dto.plantingDate),
          species,
          cloneOrProvenance,
          plantedTrees: dto.plantedTrees,
          plannedTrees: dto.plannedTrees,
          rowSpacingM: dto.rowSpacingM,
          treeSpacingM: dto.treeSpacingM,
          status: 'active',
          notes: dto.notes?.trim() || undefined,
          createdBy: context.userId,
        }],
        { session },
      );

      await this.writeAudit(
        context,
        actorEmail,
        'created',
        'planting_cohort',
        String(row._id),
        `Created planting cohort ${cohortCode}`,
        { blockId, plantedTrees: dto.plantedTrees },
        session,
      );

      return row;
    });
  }


  // ---------------------------------------------------------------------------
  // PERMANENT PLANTATION ROW REGISTER
  // ---------------------------------------------------------------------------

  listPlantationRows(
    rawContext: OrganizationContext,
    blockId?: string,
    status?: 'active' | 'retired',
  ) {
    const context = requireOrganizationContext(rawContext);
    const filters: Record<string, unknown> = {};
    if (blockId) filters.blockId = this.cleanText(blockId, 'Block ID');
    if (status) filters.status = status;
    return this.plantationRows
      .find(organizationFilter(context, filters))
      .sort({ blockId: 1, sequenceNumber: 1 })
      .lean();
  }

  async createPlantationRow(
    dto: CreatePlantationRowDto,
    user: any,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);
    const blockId = this.cleanText(dto.blockId, 'Block ID');

    // Confirm tenant ownership before touching the sequence.
    await this.assertBlockExists(context, blockId);

    // Recover the high-water mark if a counter document is missing, then initialise
    // outside the transaction to handle simultaneous first use of a block.
    const highestExistingRow = await this.plantationRows
      .findOne(organizationFilter(context, { blockId }))
      .sort({ sequenceNumber: -1 })
      .select({ sequenceNumber: 1 })
      .lean();
    const initialLastNumber = Number(highestExistingRow?.sequenceNumber || 0);
    try {
      await this.plantationRowSequences.updateOne(
        {
          organizationId: context.organizationId,
          blockId,
        },
        {
          $max: {
            lastNumber: initialLastNumber,
          },
          $setOnInsert: {
            organizationId: context.organizationId,
            blockId,
          },
        },
        {
          upsert: true,
        },
      );
        } catch (error: any) {
      if (error?.code !== 11000) {
        throw error;
      }

      // Another request may have created the counter concurrently.
      // Reconcile its high-water mark before allocating a row number.
      const existing = await this.plantationRowSequences.updateOne(
        {
          organizationId: context.organizationId,
          blockId,
        },
        {
          $max: {
            lastNumber: initialLastNumber,
          },
        },
        {
          upsert: false,
        },
      );

      if (!existing.matchedCount) {
        throw new ConflictException(
          'Plantation row sequence could not be recovered. Please retry.',
        );
      }
    }

    return this.uow.run(async (session) => {
      // Re-check inside the transaction so a stale block cannot be registered.
      await this.assertBlockExists(context, blockId, session);
      const sequence = await this.plantationRowSequences
        .findOneAndUpdate(
          { organizationId: context.organizationId, blockId },
          { $inc: { lastNumber: 1 } },
          { new: true, upsert: false },
        )
        .session(session)
        .lean();

      if (!sequence || !Number.isSafeInteger(sequence.lastNumber) || sequence.lastNumber < 1) {
        throw new ConflictException('Unable to allocate a valid plantation row number. Please retry.');
      }

      const sequenceNumber = sequence.lastNumber;
      const rowCode = `${blockId}-ROW-${String(sequenceNumber).padStart(4, '0')}`;
      const [row] = await this.plantationRows.create(
        [{
          organizationId: context.organizationId,
          blockId,
          rowCode,
          sequenceNumber,
          status: 'active',
          notes: dto.notes?.trim() || undefined,
          createdBy: context.userId,
        }],
        { session },
      );

      await this.writeAudit(
        context,
        actorEmail,
        'created',
        'plantation_row',
        String(row._id),
        `Registered plantation row ${rowCode}`,
        { blockId, rowCode, sequenceNumber },
        session,
      );
      return row;
    });
  }

  // ---------------------------------------------------------------------------
  // CENSUS CAMPAIGNS
  // ---------------------------------------------------------------------------

  listCampaigns(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);

    return this.campaigns
      .find(organizationFilter(context))
      .sort({ censusDate: -1, campaignCode: 1 })
      .lean();
  }

  async createCampaign(
    dto: CreateCensusCampaignDto,
    user: any,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);

    const campaignCode = this.cleanText(
      dto.campaignCode,
      'Campaign code',
    );
    const campaignName = this.cleanText(
      dto.campaignName,
      'Campaign name',
    );

    if (
      dto.plannedStartDate &&
      dto.plannedEndDate &&
      new Date(dto.plannedEndDate) < new Date(dto.plannedStartDate)
    ) {
      throw new BadRequestException(
        'Planned end date cannot be earlier than planned start date',
      );
    }

    return this.uow.run(async (session) => {
      await this.assertBlocksExist(context, dto.blockIds, session);

      const [row] = await this.campaigns.create(
        [{
          organizationId: context.organizationId,
          campaignCode,
          campaignName,
          blockIds: dto.blockIds.map((id) => id.trim()),
          censusDate: new Date(dto.censusDate),
          plannedStartDate: dto.plannedStartDate
            ? new Date(dto.plannedStartDate)
            : undefined,
          plannedEndDate: dto.plannedEndDate
            ? new Date(dto.plannedEndDate)
            : undefined,
          methodology: dto.methodology,
          status: 'planned',
          notes: dto.notes?.trim() || undefined,
          createdBy: context.userId,
        }],
        { session },
      );

      await this.writeAudit(
        context,
        actorEmail,
        'created',
        'census_campaign',
        String(row._id),
        `Created census campaign ${campaignCode}`,
        {
          methodology: dto.methodology,
          blockCount: dto.blockIds.length,
        },
        session,
      );

      return row;
    });
  }

    async submitCampaign(
    id: string,
    user: any,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);

    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid campaign ID');
    }

    return this.uow.run(async (session) => {
      const campaign = await this.campaigns
        .findOne(organizationFilter(context, { _id: id }))
        .session(session)
        .lean();

      if (!campaign) {
        throw new NotFoundException('Census campaign not found');
      }

      if (!['planned', 'in_progress'].includes(campaign.status)) {
        throw new ConflictException(
          'Only planned or in-progress campaigns can be submitted',
        );
      }

      const rows = await this.censusRows
        .find(organizationFilter(context, { campaignId: id }))
        .session(session)
        .lean();

      if (!rows.length) {
        throw new BadRequestException(
          'A campaign must contain census rows before submission',
        );
      }

      const coveredBlocks = new Set(
        rows.map((row) => String(row.blockId)),
      );

      const missingBlocks = campaign.blockIds.filter(
        (blockId) => !coveredBlocks.has(String(blockId)),
      );

      if (missingBlocks.length) {
        throw new BadRequestException(
          'Every campaign block must have at least one census row before submission',
        );
      }

      const updated = await this.campaigns
        .findOneAndUpdate(
          organizationFilter(context, {
            _id: id,
            status: { $in: ['planned', 'in_progress'] },
          }),
          {
            $set: {
              status: 'submitted',
              submittedAt: new Date(),
              submittedBy: context.userId,
            },
          },
          { new: true, runValidators: true },
        )
        .session(session)
        .lean();

      if (!updated) {
        throw new ConflictException(
          'Campaign status changed before submission could complete',
        );
      }

      await this.writeAudit(
        context,
        actorEmail,
        'submitted',
        'census_campaign',
        id,
        `Submitted census campaign ${campaign.campaignCode}`,
        { rowCount: rows.length },
        session,
      );

      return updated;
    });
  }

  async startCampaignReview(
    id: string,
    user: any,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);

    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid campaign ID');
    }

    return this.uow.run(async (session) => {
      const campaign = await this.campaigns
        .findOne(organizationFilter(context, { _id: id }))
        .session(session)
        .lean();

      if (!campaign) {
        throw new NotFoundException('Census campaign not found');
      }

      if (campaign.status !== 'submitted') {
        throw new ConflictException(
          'Only submitted campaigns can enter review',
        );
      }

      if (String(campaign.submittedBy) === context.userId) {
        throw new ForbiddenException(
          'The campaign submitter cannot review their own campaign',
        );
      }

      const updated = await this.campaigns
        .findOneAndUpdate(
          organizationFilter(context, {
            _id: id,
            status: 'submitted',
          }),
          {
            $set: {
              status: 'under_review',
              reviewStartedAt: new Date(),
              reviewStartedBy: context.userId,
            },
          },
          { new: true, runValidators: true },
        )
        .session(session)
        .lean();

      if (!updated) {
        throw new ConflictException(
          'Campaign status changed before review could start',
        );
      }

      await this.writeAudit(
        context,
        actorEmail,
        'review_started',
        'census_campaign',
        id,
        `Started review of census campaign ${campaign.campaignCode}`,
        {},
        session,
      );

      return updated;
    });
  }

  async approveCampaign(
    id: string,
    user: any,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);

    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid campaign ID');
    }

    return this.uow.run(async (session) => {
      const campaign = await this.campaigns
        .findOne(organizationFilter(context, { _id: id }))
        .session(session)
        .lean();

      if (!campaign) {
        throw new NotFoundException('Census campaign not found');
      }

      if (!['submitted', 'under_review'].includes(campaign.status)) {
        throw new ConflictException(
          'Only submitted or under-review campaigns can be approved',
        );
      }

      if (String(campaign.submittedBy) === context.userId) {
        throw new ForbiddenException(
          'The campaign submitter cannot approve their own campaign',
        );
      }

      const rows = await this.censusRows
        .find(organizationFilter(context, { campaignId: id }))
        .session(session)
        .lean();

      if (!rows.length) {
        throw new BadRequestException(
          'A campaign without census rows cannot be approved',
        );
      }

      if (rows.some((row) => row.verificationStatus === 'pending')) {
        throw new BadRequestException(
          'All census rows must be reviewed before campaign approval',
        );
      }

      if (rows.some((row) => !['verified', 'rejected'].includes(row.verificationStatus))) {
        throw new BadRequestException(
          'Campaign contains census rows with an unsupported verification status',
        );
      }

      const campaignBlocks = (campaign.blockIds || []).map((blockId) =>
        this.cleanText(String(blockId), 'Campaign block ID'),
      );
      const campaignBlockSet = new Set(campaignBlocks);
      if (campaignBlockSet.size !== campaignBlocks.length || !campaignBlocks.length) {
        throw new BadRequestException(
          'Campaign must contain unique, valid plantation blocks',
        );
      }

      const outOfScopeRows = rows.filter(
        (row) => !campaignBlockSet.has(String(row.blockId)),
      );
      if (outOfScopeRows.length) {
        throw new BadRequestException(
          'Census rows contain blocks outside the campaign scope',
        );
      }

      const verifiedRows = rows.filter(
        (row) => row.verificationStatus === 'verified',
      );
      const verifiedBlocks = new Set(
        verifiedRows.map((row) => String(row.blockId)),
      );
      const blocksWithoutVerifiedRows = campaignBlocks.filter(
        (blockId) => !verifiedBlocks.has(blockId),
      );
      if (blocksWithoutVerifiedRows.length) {
        throw new BadRequestException(
          'Every campaign block must have at least one verified census row',
        );
      }

      const approvedAt = new Date();
      let snapshotCount = 0;

      if (campaign.methodology === 'full_census') {
        const snapshots = campaignBlocks.map((blockId) => {
          const blockRows = verifiedRows.filter(
            (row) => String(row.blockId) === blockId,
          );
          const totals = {
            originalPositions: 0,
            livingHealthy: 0,
            livingDamaged: 0,
            deadStanding: 0,
            deadFallen: 0,
            missingPositions: 0,
            harvestedPositions: 0,
            otherRemovedPositions: 0,
          };

          for (const row of blockRows) {
            for (const [field, value] of Object.entries(row)) {
              if (Object.prototype.hasOwnProperty.call(totals, field)) {
                if (!Number.isSafeInteger(value) || Number(value) < 0) {
                  throw new BadRequestException(
                    `Verified census row ${row.rowCode} contains an invalid ${field} value`,
                  );
                }
                (totals as any)[field] += Number(value);
              }
            }

            const classified =
              Number(row.livingHealthy || 0) +
              Number(row.livingDamaged || 0) +
              Number(row.deadStanding || 0) +
              Number(row.deadFallen || 0) +
              Number(row.missingPositions || 0) +
              Number(row.harvestedPositions || 0) +
              Number(row.otherRemovedPositions || 0);
            if (classified !== Number(row.originalPositions)) {
              throw new BadRequestException(
                `Verified census row ${row.rowCode} in ${blockId} does not reconcile with original positions`,
              );
            }
          }

          const livingTrees = totals.livingHealthy + totals.livingDamaged;
          const survivalRatePercent = totals.originalPositions > 0
            ? Number(((livingTrees / totals.originalPositions) * 100).toFixed(2))
            : 0;
          const rejectedRowCount = rows.filter(
            (row) => String(row.blockId) === blockId && row.verificationStatus === 'rejected',
          ).length;

          return {
            organizationId: context.organizationId,
            campaignId: new Types.ObjectId(id),
            blockId,
            asOfDate: new Date(campaign.censusDate),
            ...totals,
            livingTrees,
            survivalRatePercent,
            methodology: 'full_census' as const,
            sourceRowCount: rows.filter((row) => String(row.blockId) === blockId).length,
            verifiedRowCount: blockRows.length,
            rejectedRowCount,
            sourceRowIds: blockRows.map((row) => row._id),
            approvedBy: context.userId,
            approvedAt,
          };
        });

        await this.inventorySnapshots.create(snapshots, { session });
        snapshotCount = snapshots.length;
      } else if (!['sample_survey', 'verification'].includes(campaign.methodology)) {
        throw new BadRequestException('Unsupported census methodology');
      }

      const updated = await this.campaigns
        .findOneAndUpdate(
          organizationFilter(context, {
            _id: id,
            status: { $in: ['submitted', 'under_review'] },
          }),
          {
            $set: {
              status: 'approved',
              approvedAt,
              approvedBy: context.userId,
            },
          },
          { new: true, runValidators: true },
        )
        .session(session)
        .lean();

      if (!updated) {
        throw new ConflictException(
          'Campaign status changed before approval could complete',
        );
      }

      await this.writeAudit(
        context,
        actorEmail,
        'approved',
        'census_campaign',
        id,
        `Approved census campaign ${campaign.campaignCode}`,
        {
          methodology: campaign.methodology,
          rowCount: rows.length,
          verifiedRowCount: verifiedRows.length,
          rejectedRowCount: rows.filter(
            (row) => row.verificationStatus === 'rejected',
          ).length,
          snapshotCount,
        },
        session,
      );

      return updated;
    });
  }

  async rejectCampaign(
    id: string,
    dto: RejectCensusCampaignDto,
    user: any,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);
    const reason = this.cleanText(dto.reason, 'Rejection reason');

    if (reason.length > 2000) {
      throw new BadRequestException(
        'Rejection reason cannot exceed 2000 characters',
      );
    }

    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid campaign ID');
    }

    return this.uow.run(async (session) => {
      const campaign = await this.campaigns
        .findOne(organizationFilter(context, { _id: id }))
        .session(session)
        .lean();

      if (!campaign) {
        throw new NotFoundException('Census campaign not found');
      }

      if (!['submitted', 'under_review'].includes(campaign.status)) {
        throw new ConflictException(
          'Only submitted or under-review campaigns can be rejected',
        );
      }

      const updated = await this.campaigns
        .findOneAndUpdate(
          organizationFilter(context, {
            _id: id,
            status: { $in: ['submitted', 'under_review'] },
          }),
          {
            $set: {
              status: 'rejected',
              rejectedAt: new Date(),
              rejectedBy: context.userId,
              rejectionReason: reason,
            },
          },
          { new: true, runValidators: true },
        )
        .session(session)
        .lean();

      if (!updated) {
        throw new ConflictException(
          'Campaign status changed before rejection could complete',
        );
      }

      await this.writeAudit(
        context,
        actorEmail,
        'rejected',
        'census_campaign',
        id,
        `Rejected census campaign ${campaign.campaignCode}`,
        { reason },
        session,
      );

      return updated;
    });
  }

  // ---------------------------------------------------------------------------
  // APPROVED INVENTORY SNAPSHOTS
  // ---------------------------------------------------------------------------

  listInventorySnapshots(
    rawContext: OrganizationContext,
    filters: { blockId?: string; campaignId?: string } = {},
  ) {
    const context = requireOrganizationContext(rawContext);
    const query: Record<string, unknown> = {};

    if (filters.blockId) {
      query.blockId = this.cleanText(filters.blockId, 'Block ID');
    }

    if (filters.campaignId) {
      if (!Types.ObjectId.isValid(filters.campaignId)) {
        throw new BadRequestException('Invalid campaign ID');
      }
      query.campaignId = new Types.ObjectId(filters.campaignId);
    }

    return this.inventorySnapshots
      .find(organizationFilter(context, query))
      .sort({ asOfDate: -1, blockId: 1, createdAt: -1 })
      .lean();
  }

  // ---------------------------------------------------------------------------
  // ROW-LEVEL CENSUS
  // ---------------------------------------------------------------------------

  listCensusRows(
    rawContext: OrganizationContext,
    campaignId?: string,
  ) {
    const context = requireOrganizationContext(rawContext);
    const filters: Record<string, unknown> = {};

    if (campaignId) filters.campaignId = campaignId;

    return this.censusRows
      .find(organizationFilter(context, filters))
      .sort({ surveyDate: -1, blockId: 1, rowCode: 1 })
      .lean();
  }

  private isSameCensusSubmission(existing: any, expected: any): boolean {
    const existingDate = new Date(existing.surveyDate).getTime();

    return (
      existing.blockId === expected.blockId &&
      existing.rowCode === expected.rowCode &&
      (!expected.plantationRowId || String(existing.plantationRowId) === String(expected.plantationRowId)) &&
      existing.originalPositions === expected.originalPositions &&
      existing.livingHealthy === expected.livingHealthy &&
      existing.livingDamaged === expected.livingDamaged &&
      existing.deadStanding === expected.deadStanding &&
      existing.deadFallen === expected.deadFallen &&
      existing.missingPositions === expected.missingPositions &&
      existing.harvestedPositions === expected.harvestedPositions &&
      existing.otherRemovedPositions === expected.otherRemovedPositions &&
      existingDate === expected.surveyDate.getTime() &&
      (existing.notes?.trim() || undefined) === expected.notes
    );
  }

  private isClientSubmissionDuplicate(error: any): boolean {
    if (error?.code !== 11000) return false;

    const expectedKeys = [
      'organizationId',
      'campaignId',
      'clientSubmissionId',
    ];

    const keyPattern = error?.keyPattern;

    if (keyPattern) {
      const actualKeys = Object.keys(keyPattern).sort();
      return (
        actualKeys.length === expectedKeys.length &&
        actualKeys.every((key, index) => key === [...expectedKeys].sort()[index])
      );
    }

    return String(error?.message || '').includes(
      'uniq_census_row_offline_submission_per_campaign',
    );
  }

  async createCensusRow(
    dto: CreateCensusRowDto,
    user: any,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);

    const blockId = this.cleanText(dto.blockId, 'Block ID');
    const requestedRowCode = dto.rowCode?.trim();
    const plantationRowId = dto.plantationRowId?.trim();
    if (!plantationRowId && !requestedRowCode) {
      throw new BadRequestException('Select a registered plantation row');
    }
    let rowCode = requestedRowCode || '';
    const clientSubmissionId = dto.clientSubmissionId?.trim() || undefined;

    const counts = {
      originalPositions: dto.originalPositions,
      livingHealthy: dto.livingHealthy ?? 0,
      livingDamaged: dto.livingDamaged ?? 0,
      deadStanding: dto.deadStanding ?? 0,
      deadFallen: dto.deadFallen ?? 0,
      missingPositions: dto.missingPositions ?? 0,
      harvestedPositions: dto.harvestedPositions ?? 0,
      otherRemovedPositions: dto.otherRemovedPositions ?? 0,
    };

    const livingTrees = counts.livingHealthy + counts.livingDamaged;

    const reconciledTotal =
      livingTrees +
      counts.deadStanding +
      counts.deadFallen +
      counts.missingPositions +
      counts.harvestedPositions +
      counts.otherRemovedPositions;

    if (reconciledTotal !== counts.originalPositions) {
      throw new BadRequestException(
        `Census counts do not reconcile. Original positions: ${counts.originalPositions}; classified positions: ${reconciledTotal}.`,
      );
    }

    const expectedSubmission = {
      blockId,
      rowCode,
      plantationRowId,
      ...counts,
      surveyDate: new Date(dto.surveyDate),
      notes: dto.notes?.trim() || undefined,
    };

    try {
      return await this.uow.run(async (session) => {
        const campaign = await this.campaigns
          .findOne(
            organizationFilter(context, {
              _id: dto.campaignId,
            }),
          )
          .session(session)
          .lean();

        if (!campaign) {
          throw new NotFoundException(
            'Census campaign not found in this organisation',
          );
        }

        if (!['planned', 'in_progress'].includes(campaign.status)) {
          throw new ConflictException(
            'Census rows can only be added to planned or in-progress campaigns',
          );
        }

        if (!campaign.blockIds.includes(blockId)) {
          throw new BadRequestException(
            'The selected block is not part of this census campaign',
          );
        }

        await this.assertBlockExists(context, blockId, session);

        let resolvedPlantationRowId: Types.ObjectId | undefined;
        if (plantationRowId) {
          if (!Types.ObjectId.isValid(plantationRowId)) {
            throw new BadRequestException('Invalid plantation row ID');
          }
          const registeredRow = await this.plantationRows
            .findOne(organizationFilter(context, {
              _id: plantationRowId,
              blockId,
              status: 'active',
            }))
            .session(session)
            .lean();
          if (!registeredRow) {
            throw new NotFoundException(
              'Active plantation row was not found in this organisation and block',
            );
          }
          if (requestedRowCode && requestedRowCode !== registeredRow.rowCode) {
            throw new ConflictException('Supplied row code does not match the registered plantation row');
          }
          rowCode = registeredRow.rowCode;
          resolvedPlantationRowId = new Types.ObjectId(plantationRowId);
          expectedSubmission.rowCode = rowCode;
          expectedSubmission.plantationRowId = String(resolvedPlantationRowId);
        }

        if (clientSubmissionId) {
          const existing = await this.censusRows
            .findOne(
              organizationFilter(context, {
                campaignId: dto.campaignId,
                clientSubmissionId,
              }),
            )
            .session(session)
            .lean();

          if (existing) {
            if (!this.isSameCensusSubmission(existing, expectedSubmission)) {
              throw new ConflictException(
                'This offline submission ID has already been used with different census data',
              );
            }

            return existing;
          }
        }

        const [row] = await this.censusRows.create(
          [{
            organizationId: context.organizationId,
            campaignId: dto.campaignId,
            ...expectedSubmission,
            plantationRowId: resolvedPlantationRowId,
            surveyorId: context.userId,
            verificationStatus: 'pending',
            clientSubmissionId,
            createdBy: context.userId,
          }],
          { session },
        );

        await this.writeAudit(
          context,
          actorEmail,
          'created',
          'census_row',
          String(row._id),
          `Recorded census row ${rowCode} for block ${blockId}`,
          {
            campaignId: dto.campaignId,
            originalPositions: counts.originalPositions,
            livingTrees,
            verificationStatus: 'pending',
          },
          session,
        );

        return row;
      });
    } catch (error) {
      if (
        !clientSubmissionId ||
        !this.isClientSubmissionDuplicate(error)
      ) {
        throw error;
      }

      // The failed transaction has ended. Re-read outside that transaction.
      const existing = await this.censusRows
        .findOne(
          organizationFilter(context, {
            campaignId: dto.campaignId,
            clientSubmissionId,
          }),
        )
        .lean();

      if (!existing) throw error;

      if (!this.isSameCensusSubmission(existing, expectedSubmission)) {
        throw new ConflictException(
          'This offline submission ID has already been used with different census data',
        );
      }

      return existing;
    }
  }

  async verifyCensusRow(
    id: string,
    user: any,
    rawContext: OrganizationContext,
  ) {
    return this.reviewCensusRow(
      id,
      user,
      rawContext,
      'verified',
    );
  }

  async rejectCensusRow(
    id: string,
    reason: string,
    user: any,
    rawContext: OrganizationContext,
  ) {
    const rejectionReason = this.cleanText(reason, 'Rejection reason');

    if (rejectionReason.length > 2000) {
      throw new BadRequestException(
        'Rejection reason cannot exceed 2000 characters',
      );
    }

    return this.reviewCensusRow(
      id,
      user,
      rawContext,
      'rejected',
      rejectionReason,
    );
  }

  private async reviewCensusRow(
    id: string,
    user: any,
    rawContext: OrganizationContext,
    decision: 'verified' | 'rejected',
    rejectionReason?: string,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);

    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid census row ID');
    }

    return this.uow.run(async (session) => {
      const filter = organizationFilter(context, {
        _id: id,
      });

      const existing = await this.censusRows
        .findOne(filter)
        .session(session)
        .lean();

      if (!existing) {
        throw new NotFoundException(
          'Census row not found in this organisation',
        );
      }

      if (String(existing.surveyorId) === context.userId) {
        throw new ForbiddenException(
          'A user cannot review their own census submission',
        );
      }

      if (existing.verificationStatus !== 'pending') {
        throw new ConflictException(
          'Only pending census rows can be reviewed',
        );
      }

      const reviewedAt = new Date();

      const update =
        decision === 'verified'
          ? {
              verificationStatus: 'verified',
              verifiedBy: context.userId,
              verifiedAt: reviewedAt,
            }
          : {
              verificationStatus: 'rejected',
              rejectedBy: context.userId,
              rejectedAt: reviewedAt,
              rejectionReason,
            };

      const reviewedRow = await this.censusRows
        .findOneAndUpdate(
          organizationFilter(context, {
            _id: id,
            verificationStatus: 'pending',
          }),
          { $set: update },
          {
            new: true,
            runValidators: true,
          },
        )
        .session(session)
        .lean();

      if (!reviewedRow) {
        throw new ConflictException(
          'This census row has already been reviewed',
        );
      }

      await this.writeAudit(
        context,
        actorEmail,
        decision,
        'census_row',
        String(existing._id),
        decision === 'verified'
          ? `Verified census row ${existing.rowCode}`
          : `Rejected census row ${existing.rowCode}`,
        {
          campaignId: String(existing.campaignId),
          blockId: existing.blockId,
          rowCode: existing.rowCode,
          previousStatus: 'pending',
          verificationStatus: decision,
          ...(decision === 'rejected'
            ? { rejectionReason }
            : {}),
        },
        session,
      );

      return reviewedRow;
    });
  }

  // ---------------------------------------------------------------------------
  // MORTALITY OBSERVATIONS
  // ---------------------------------------------------------------------------

  listMortalityObservations(
    rawContext: OrganizationContext,
    filters?: { blockId?: string; cohortId?: string },
  ) {
    const context = requireOrganizationContext(rawContext);
    const safeFilters: Record<string, unknown> = {};

    if (filters?.blockId) {
      safeFilters.blockId = this.cleanText(filters.blockId, 'Block ID');
    }
    if (filters?.cohortId) safeFilters.cohortId = filters.cohortId;

    return this.mortalityObservations
      .find(organizationFilter(context, safeFilters))
      .sort({ observedDate: -1 })
      .lean();
  }

  private sameMortalitySubmission(existing: any, expected: {
    blockId: string;
    cohortId?: string;
    rowCode?: string;
    observedDate: Date;
    treesAffected: number;
    condition: string;
    suspectedCause: string;
    evidenceRefs: string[];
    notes?: string;
  }): boolean {
    return (
      String(existing.blockId) === expected.blockId &&
      String(existing.cohortId ?? '') === String(expected.cohortId ?? '') &&
      String(existing.rowCode ?? '') === String(expected.rowCode ?? '') &&
      new Date(existing.observedDate).getTime() === expected.observedDate.getTime() &&
      Number(existing.treesAffected) === expected.treesAffected &&
      existing.condition === expected.condition &&
      (existing.suspectedCause || 'unknown') === expected.suspectedCause &&
      JSON.stringify(existing.evidenceRefs ?? []) === JSON.stringify(expected.evidenceRefs) &&
      String(existing.notes ?? '').trim() === String(expected.notes ?? '').trim()
    );
  }

  private isMortalitySubmissionDuplicate(error: any): boolean {
    if (error?.code !== 11000) return false;

    const keys = Object.keys(error?.keyPattern ?? {}).sort();
    const expectedKeys = ['blockId', 'clientSubmissionId', 'organizationId'];

    return (
      (keys.length === expectedKeys.length &&
        keys.every((key, index) => key === expectedKeys[index])) ||
      String(error?.message ?? '').includes('uniq_mortality_offline_submission')
    );
  }

  async createMortalityObservation(
    dto: CreateMortalityObservationDto,
    user: any,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);

    const blockId = this.cleanText(dto.blockId, 'Block ID');
    const rowCode = dto.rowCode?.trim() || undefined;
    const cohortId = dto.cohortId?.trim() || undefined;
    const clientSubmissionId = dto.clientSubmissionId?.trim() || undefined;
    const observedDate = new Date(dto.observedDate);
    const suspectedCause = dto.suspectedCause || 'unknown';
    const evidenceRefs = (dto.evidenceRefs ?? [])
      .map((item) => item.trim())
      .filter(Boolean);
    const notes = dto.notes?.trim() || undefined;

    if (Number.isNaN(observedDate.getTime())) {
      throw new BadRequestException('Observed date is invalid');
    }
    if (!Number.isInteger(dto.treesAffected) || dto.treesAffected < 1) {
      throw new BadRequestException('Trees affected must be a positive whole number');
    }

    const expected = {
      blockId,
      cohortId,
      rowCode,
      observedDate,
      treesAffected: dto.treesAffected,
      condition: dto.condition,
      suspectedCause,
      evidenceRefs,
      notes,
    };

    try {
      return await this.uow.run(async (session) => {
        await this.assertBlockExists(context, blockId, session);

        if (cohortId) {
          const cohort = await this.cohorts
            .findOne(organizationFilter(context, { _id: cohortId, blockId }))
            .session(session)
            .lean();

          if (!cohort) {
            throw new NotFoundException(
              'Planting cohort was not found in this organisation and block',
            );
          }
        }

        if (clientSubmissionId) {
          const existing = await this.mortalityObservations
            .findOne(organizationFilter(context, { blockId, clientSubmissionId }))
            .session(session)
            .lean();

          if (existing) {
            if (!this.sameMortalitySubmission(existing, expected)) {
              throw new ConflictException(
                'This mortality submission ID has already been used with different data',
              );
            }
            return existing;
          }
        }

        const [row] = await this.mortalityObservations.create(
          [{
            organizationId: context.organizationId,
            blockId,
            cohortId,
            rowCode,
            observedDate,
            treesAffected: dto.treesAffected,
            condition: dto.condition,
            suspectedCause,
            evidenceRefs,
            verificationStatus: 'pending',
            clientSubmissionId,
            notes,
            recordedBy: context.userId,
            createdBy: context.userId,
          }],
          { session },
        );

        await this.writeAudit(
          context,
          actorEmail,
          'created',
          'mortality_observation',
          String(row._id),
          'Recorded ' + dto.treesAffected + ' ' +
            dto.condition.replace('_', ' ') + ' trees in block ' + blockId,
          {
            blockId,
            cohortId,
            treesAffected: dto.treesAffected,
            condition: dto.condition,
            suspectedCause,
            clientSubmissionId,
          },
          session,
        );

        return row;
      });
    } catch (error) {
      if (!clientSubmissionId || !this.isMortalitySubmissionDuplicate(error)) {
        throw error;
      }

      const existing = await this.mortalityObservations
        .findOne(organizationFilter(context, { blockId, clientSubmissionId }))
        .lean();

      if (!existing) throw error;

      if (!this.sameMortalitySubmission(existing, expected)) {
        throw new ConflictException(
          'This mortality submission ID has already been used with different data',
        );
      }
      return existing;
    }
  }
  // ---------------------------------------------------------------------------
  // REPLANTING EVENTS
  // ---------------------------------------------------------------------------

  listReplantingEvents(
    rawContext: OrganizationContext,
    filters?: { blockId?: string; status?: string },
  ) {
    const context = requireOrganizationContext(rawContext);
    const safeFilters: Record<string, unknown> = {};

    if (filters?.blockId) {
      safeFilters.blockId = this.cleanText(filters.blockId, 'Block ID');
    }

    if (filters?.status) {
      const allowedStatuses = [
        'draft', 'submitted', 'approved', 'rejected', 'cancelled',
      ];

      if (!allowedStatuses.includes(filters.status)) {
        throw new BadRequestException('Invalid replanting status filter');
      }

      safeFilters.status = filters.status;
    }

    return this.replantingEvents
      .find(organizationFilter(context, safeFilters))
      .sort({ plantingDate: -1, createdAt: -1 })
      .lean();
  }

  private sameReplantingSubmission(
    existingEvent: any,
    existingCohort: any,
    expected: any,
  ): boolean {
    const sameDate = (left: any, right: Date) =>
      new Date(left).getTime() === right.getTime();

    return (
      String(existingEvent.blockId) === expected.blockId &&
      String(existingEvent.eventCode) === expected.eventCode &&
      String(existingEvent.sourceCohortId ?? '') ===
        String(expected.sourceCohortId ?? '') &&
      String(existingEvent.mortalityObservationId ?? '') ===
        String(expected.mortalityObservationId ?? '') &&
      existingEvent.reason === expected.reason &&
      sameDate(existingEvent.plantingDate, expected.plantingDate) &&
      String(existingEvent.notes ?? '').trim() ===
        String(expected.eventNotes ?? '').trim() &&
      String(existingCohort.blockId) === expected.blockId &&
      String(existingCohort.cohortCode) === expected.cohort.cohortCode &&
      sameDate(existingCohort.plantingDate, expected.cohort.plantingDate) &&
      String(existingCohort.species) === expected.cohort.species &&
      String(existingCohort.cloneOrProvenance ?? '') ===
        expected.cohort.cloneOrProvenance &&
      Number(existingCohort.plantedTrees) ===
        expected.cohort.plantedTrees &&
      (existingCohort.plannedTrees ?? undefined) ===
        expected.cohort.plannedTrees &&
      (existingCohort.rowSpacingM ?? undefined) ===
        expected.cohort.rowSpacingM &&
      (existingCohort.treeSpacingM ?? undefined) ===
        expected.cohort.treeSpacingM &&
      String(existingCohort.notes ?? '').trim() ===
        String(expected.cohort.notes ?? '').trim()
    );
  }

  private isReplantingSubmissionDuplicate(error: any): boolean {
    if (error?.code !== 11000) return false;

    const expectedKeys = [
      'blockId',
      'clientSubmissionId',
      'organizationId',
    ];

    const actualKeys = Object.keys(error?.keyPattern ?? {}).sort();

    if (actualKeys.length) {
      return (
        actualKeys.length === expectedKeys.length &&
        actualKeys.every(
          (key, index) => key === [...expectedKeys].sort()[index],
        )
      );
    }

    return String(error?.message ?? '').includes(
      'uniq_replanting_offline_submission',
    );
  }

  private async findReplantingResult(
    context: OrganizationContext,
    event: any,
    session?: ClientSession,
  ) {
    const query = this.cohorts.findOne(
      organizationFilter(context, {
        _id: event.newCohortId,
        blockId: event.blockId,
      }),
    );

    const cohort = session
      ? await query.session(session).lean()
      : await query.lean();

    return cohort ? { event, cohort } : null;
  }

  async createReplantingEvent(
    dto: CreateReplantingEventDto,
    user: any,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);

    const blockId = this.cleanText(dto.newCohort.blockId, 'Block ID');
    const eventCode = this.cleanText(dto.eventCode, 'Event code');
    const cohortCode = this.cleanText(
      dto.newCohort.cohortCode,
      'New cohort code',
    );
    const species = this.cleanText(dto.newCohort.species, 'Species');
    const cloneOrProvenance = this.cleanText(
      dto.newCohort.cloneOrProvenance,
      'Clone or provenance',
    );

    const plantingDate = new Date(dto.newCohort.plantingDate);
    const reason = dto.reason;
    const allowedReasons = [
      'mortality_replacement',
      'gap_filling',
      'expansion',
      'other',
    ];

    if (!allowedReasons.includes(reason)) {
      throw new BadRequestException('Invalid replanting reason');
    }
    const sourceCohortId = dto.sourceCohortId?.trim() || undefined;
    const mortalityObservationId =
      dto.mortalityObservationId?.trim() || undefined;
    const clientSubmissionId =
      dto.clientSubmissionId?.trim() || undefined;
    const eventNotes = dto.notes?.trim() || undefined;

    const cohortPayload = {
      cohortCode,
      plantingDate,
      species,
      cloneOrProvenance,
      plantedTrees: dto.newCohort.plantedTrees,
      plannedTrees: dto.newCohort.plannedTrees,
      rowSpacingM: dto.newCohort.rowSpacingM,
      treeSpacingM: dto.newCohort.treeSpacingM,
      notes: dto.newCohort.notes?.trim() || undefined,
    };

    const expected = {
      blockId,
      eventCode,
      sourceCohortId,
      mortalityObservationId,
      reason,
      plantingDate,
      eventNotes,
      cohort: cohortPayload,
    };

    if (Number.isNaN(plantingDate.getTime())) {
      throw new BadRequestException('Invalid replanting date');
    }

    if (
      !Number.isInteger(cohortPayload.plantedTrees) ||
      cohortPayload.plantedTrees < 0
    ) {
      throw new BadRequestException(
        'Planted trees must be a non-negative integer',
      );
    }

    if (
      cohortPayload.plannedTrees !== undefined &&
      (!Number.isInteger(cohortPayload.plannedTrees) ||
        cohortPayload.plannedTrees < cohortPayload.plantedTrees)
    ) {
      throw new BadRequestException(
        'Planned trees cannot be fewer than actual planted trees',
      );
    }

    for (const [field, value] of [
      ['Row spacing', cohortPayload.rowSpacingM],
      ['Tree spacing', cohortPayload.treeSpacingM],
    ] as const) {
      if (
        value !== undefined &&
        (!Number.isFinite(value) || value < 0.01)
      ) {
        throw new BadRequestException(
          `${field} must be at least 0.01 metres`,
        );
      }
    }

    if (reason === 'mortality_replacement' && !mortalityObservationId) {
      throw new BadRequestException(
        'A mortality observation is required for mortality replacement',
      );
    }

    try {
      return await this.uow.run(async (session) => {
        await this.assertBlockExists(context, blockId, session);

        if (sourceCohortId) {
          const sourceCohort = await this.cohorts
            .findOne(
              organizationFilter(context, {
                _id: sourceCohortId,
                blockId,
              }),
            )
            .session(session)
            .lean();

          if (!sourceCohort) {
            throw new NotFoundException(
              'Source cohort was not found in this organisation and block',
            );
          }
        }

        if (mortalityObservationId) {
          const observation = await this.mortalityObservations
            .findOne(
              organizationFilter(context, {
                _id: mortalityObservationId,
                blockId,
              }),
            )
            .session(session)
            .lean();

          if (!observation) {
            throw new NotFoundException(
              'Mortality observation was not found in this organisation and block',
            );
          }
        }

        if (clientSubmissionId) {
          const existing = await this.replantingEvents
            .findOne(
              organizationFilter(context, {
                blockId,
                clientSubmissionId,
              }),
            )
            .session(session)
            .lean();

          if (existing) {
            const result = await this.findReplantingResult(
              context,
              existing,
              session,
            );

            if (
              !result ||
              !this.sameReplantingSubmission(
                result.event,
                result.cohort,
                expected,
              )
            ) {
              throw new ConflictException(
                'This offline replanting submission ID has already been used with different data',
              );
            }

            return result;
          }
        }

        const [cohort] = await this.cohorts.create(
          [{
            organizationId: context.organizationId,
            blockId,
            ...cohortPayload,
            status: 'active',
            createdBy: context.userId,
          }],
          { session },
        );

        const submittedAt = new Date();

        const [event] = await this.replantingEvents.create(
          [{
            organizationId: context.organizationId,
            blockId,
            eventCode,
            sourceCohortId,
            newCohortId: cohort._id,
            mortalityObservationId,
            plantingDate,
            reason,
            status: 'submitted',
            submittedAt,
            clientSubmissionId,
            notes: eventNotes,
            recordedBy: context.userId,
            createdBy: context.userId,
          }],
          { session },
        );

        await this.writeAudit(
          context,
          actorEmail,
          'created',
          'planting_cohort',
          String(cohort._id),
          `Created replanting cohort ${cohortCode}`,
          {
            blockId,
            plantedTrees: cohortPayload.plantedTrees,
            replantingEventCode: eventCode,
          },
          session,
        );

        await this.writeAudit(
          context,
          actorEmail,
          'created',
          'replanting_event',
          String(event._id),
          `Recorded replanting event ${eventCode}`,
          {
            blockId,
            newCohortId: String(cohort._id),
            reason,
            status: 'submitted',
          },
          session,
        );

        return { event, cohort };
      });
    } catch (error: any) {
      if (error?.code === 11000) {
        const duplicateKeys = Object.keys(error?.keyPattern ?? {})
          .sort()
          .join(',');

        if (duplicateKeys === 'eventCode,organizationId') {
          throw new ConflictException(
            'A replanting event with this event code already exists',
          );
        }

        if (duplicateKeys === 'blockId,cohortCode,organizationId') {
          throw new ConflictException(
            'A planting cohort with this code already exists in the block',
          );
        }
      }

      if (!this.isReplantingSubmissionDuplicate(error)) {
        throw error;
      }

      const existing = await this.replantingEvents
        .findOne(
          organizationFilter(context, {
            blockId,
            clientSubmissionId,
          }),
        )
        .lean();

      if (!existing) throw error;

      const result = await this.findReplantingResult(context, existing);

      if (
        !result ||
        !this.sameReplantingSubmission(
          result.event,
          result.cohort,
          expected,
        )
      ) {
        throw new ConflictException(
          'This offline replanting submission ID has already been used with different data',
        );
      }

      return result;
    }
  }
  // PERMANENT SAMPLE PLOTS
  // ---------------------------------------------------------------------------

  listSamplePlots(
    rawContext: OrganizationContext,
    blockId?: string,
  ) {
    const context = requireOrganizationContext(rawContext);
    const filters: Record<string, unknown> = {};

    if (blockId) filters.blockId = blockId;

    return this.samplePlots
      .find(organizationFilter(context, filters))
      .sort({ blockId: 1, plotCode: 1 })
      .lean();
  }

  async createSamplePlot(
    dto: CreateSamplePlotDto,
    user: any,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);

    const blockId = this.cleanText(dto.blockId, 'Block ID');
    const plotCode = this.cleanText(dto.plotCode, 'Plot code');

    const hasLatitude = dto.latitude !== undefined;
    const hasLongitude = dto.longitude !== undefined;

    if (hasLatitude !== hasLongitude) {
      throw new BadRequestException(
        'Latitude and longitude must be supplied together',
      );
    }

    if (
      hasLatitude &&
      (dto.latitude! < -90 || dto.latitude! > 90)
    ) {
      throw new BadRequestException('Latitude must be between -90 and 90');
    }

    if (
      hasLongitude &&
      (dto.longitude! < -180 || dto.longitude! > 180)
    ) {
      throw new BadRequestException(
        'Longitude must be between -180 and 180',
      );
    }

    return this.uow.run(async (session) => {
      await this.assertBlockExists(context, blockId, session);

      const [row] = await this.samplePlots.create(
        [{
          organizationId: context.organizationId,
          blockId,
          plotCode,
          areaM2: dto.areaM2,
          radiusM: dto.radiusM,
          latitude: dto.latitude,
          longitude: dto.longitude,
          establishedDate: new Date(dto.establishedDate),
          active: true,
          notes: dto.notes?.trim() || undefined,
          createdBy: context.userId,
        }],
        { session },
      );

      await this.writeAudit(
        context,
        actorEmail,
        'created',
        'sample_plot',
        String(row._id),
        `Established sample plot ${plotCode} in block ${blockId}`,
        {
          areaM2: dto.areaM2,
          hasCoordinates: hasLatitude,
        },
        session,
      );

      return row;
    });
  }

  // ---------------------------------------------------------------------------
  // HISTORICAL PLOT MEASUREMENTS
  // ---------------------------------------------------------------------------

  listPlotMeasurements(
    rawContext: OrganizationContext,
    plotId?: string,
  ) {
    const context = requireOrganizationContext(rawContext);
    const filters: Record<string, unknown> = {};

    if (plotId) filters.plotId = plotId;

    return this.plotMeasurements
      .find(organizationFilter(context, filters))
      .sort({ measurementDate: -1 })
      .lean();
  }

  async createPlotMeasurement(
    dto: CreatePlotMeasurementDto,
    user: any,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);

    if (dto.livingTrees > dto.treesAssessed) {
      throw new BadRequestException(
        'Living trees cannot exceed the number of trees assessed',
      );
    }

    return this.uow.run(async (session) => {
      const plot = await this.samplePlots
        .findOne(
          organizationFilter(context, {
            _id: dto.plotId,
            active: true,
          }),
        )
        .session(session)
        .lean();

      if (!plot) {
        throw new NotFoundException(
          'Active sample plot not found in this organisation',
        );
      }

      const measurementDate = new Date(dto.measurementDate);

      if (measurementDate < new Date(plot.establishedDate)) {
        throw new BadRequestException(
          'Measurement date cannot be earlier than plot establishment',
        );
      }

      const [row] = await this.plotMeasurements.create(
        [{
          organizationId: context.organizationId,
          plotId: plot._id,
          blockId: plot.blockId,
          measurementDate,
          treesAssessed: dto.treesAssessed,
          livingTrees: dto.livingTrees,
          averageHeightM: dto.averageHeightM,
          averageDbhCm: dto.averageDbhCm,
          healthNotes: dto.healthNotes?.trim() || undefined,
          notes: dto.notes?.trim() || undefined,
          recordedBy: context.userId,
        }],
        { session },
      );

      await this.writeAudit(
        context,
        actorEmail,
        'created',
        'plot_measurement',
        String(row._id),
        `Recorded measurement for sample plot ${plot.plotCode}`,
        {
          plotId: String(plot._id),
          blockId: plot.blockId,
          treesAssessed: dto.treesAssessed,
          livingTrees: dto.livingTrees,
        },
        session,
      );

      return row;
    });
  }
}

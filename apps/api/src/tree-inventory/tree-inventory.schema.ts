import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export const CENSUS_STATUSES = [
  'draft',
  'planned',
  'in_progress',
  'submitted',
  'under_review',
  'approved',
  'rejected',
  'closed',
] as const;

export const CENSUS_VERIFICATION_STATUSES = [
  'pending',
  'verified',
  'rejected',
] as const;

export const COHORT_STATUSES = [
  'active',
  'completed',
  'cancelled',
] as const;

/**
 * A planting cohort represents one planting or replanting event.
 * Historical cohorts must not be overwritten when trees are replanted.
 */
@Schema({ timestamps: true, collection: 'plantation_planting_cohorts' })
export class PlantingCohort {
  @Prop({ required: true, trim: true, index: true })
  organizationId!: string;

  @Prop({ required: true, trim: true })
  blockId!: string;

  @Prop({ required: true, trim: true })
  cohortCode!: string;

  @Prop({ required: true })
  plantingDate!: Date;

  @Prop({ required: true, trim: true })
  species!: string;

  @Prop()
  cloneOrProvenance?: string;

  @Prop({ required: true, min: 0 })
  plantedTrees!: number;

  @Prop({ min: 0 })
  plannedTrees?: number;

  @Prop({ min: 0 })
  rowSpacingM?: number;

  @Prop({ min: 0 })
  treeSpacingM?: number;

  @Prop({ type: String, enum: COHORT_STATUSES, default: 'active' })
  status!: (typeof COHORT_STATUSES)[number];

  @Prop()
  notes?: string;

  @Prop({ required: true })
  createdBy!: string;
}

export type PlantingCohortDocument = HydratedDocument<PlantingCohort>;

export const PlantingCohortSchema =
  SchemaFactory.createForClass(PlantingCohort);

PlantingCohortSchema.index(
  { organizationId: 1, blockId: 1, cohortCode: 1 },
  { unique: true },
);

PlantingCohortSchema.index(
  { organizationId: 1, blockId: 1, plantingDate: -1 },
);

/**
 * A census campaign defines the scope and lifecycle of a tree inventory.
 */
@Schema({ timestamps: true, collection: 'plantation_census_campaigns' })
export class CensusCampaign {
  @Prop({ required: true, trim: true, index: true })
  organizationId!: string;

  @Prop({ required: true, trim: true, unique: false })
  campaignCode!: string;

  @Prop({ required: true, trim: true })
  campaignName!: string;

  @Prop({ type: [String], required: true, default: [] })
  blockIds!: string[];

  @Prop({ required: true })
  censusDate!: Date;

  @Prop()
  plannedStartDate?: Date;

  @Prop()
  plannedEndDate?: Date;

  @Prop({
    type: String,
    enum: CENSUS_STATUSES,
    default: 'draft',
    index: true,
  })
  status!: (typeof CENSUS_STATUSES)[number];

  @Prop({
    enum: ['full_census', 'sample_survey', 'verification'],
    required: true,
  })
  methodology!: string;

  @Prop()
  submittedAt?: Date;

  @Prop()
  approvedAt?: Date;

  @Prop()
  approvedBy?: string;

  @Prop()
  notes?: string;

  @Prop({ required: true })
  createdBy!: string;
}

export type CensusCampaignDocument = HydratedDocument<CensusCampaign>;

export const CensusCampaignSchema =
  SchemaFactory.createForClass(CensusCampaign);

CensusCampaignSchema.index(
  { organizationId: 1, campaignCode: 1 },
  { unique: true },
);

CensusCampaignSchema.index(
  { organizationId: 1, status: 1, censusDate: -1 },
);

/**
 * A census row stores actual observations for one physical plantation row.
 * Living damaged trees remain part of the living tree count.
 */
@Schema({ timestamps: true, collection: 'plantation_census_rows' })
export class CensusRow {
  @Prop({ required: true, trim: true, index: true })
  organizationId!: string;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  campaignId!: Types.ObjectId;

  @Prop({ required: true, trim: true })
  blockId!: string;

  @Prop({ required: true, trim: true })
  rowCode!: string;

  @Prop({ required: true, min: 0 })
  originalPositions!: number;

  @Prop({ required: true, min: 0, default: 0 })
  livingHealthy!: number;

  @Prop({ required: true, min: 0, default: 0 })
  livingDamaged!: number;

  @Prop({ required: true, min: 0, default: 0 })
  deadStanding!: number;

  @Prop({ required: true, min: 0, default: 0 })
  deadFallen!: number;

  @Prop({ required: true, min: 0, default: 0 })
  missingPositions!: number;

  @Prop({ required: true, min: 0, default: 0 })
  harvestedPositions!: number;

  @Prop({ required: true, min: 0, default: 0 })
  otherRemovedPositions!: number;

  @Prop({ required: true })
  surveyDate!: Date;

  @Prop({ required: true, trim: true })
  surveyorId!: string;

  @Prop({
    type: String,
    enum: CENSUS_VERIFICATION_STATUSES,
    default: 'pending',
    index: true,
  })
  verificationStatus!: (typeof CENSUS_VERIFICATION_STATUSES)[number];

  @Prop()
  verifiedBy?: string;

  @Prop()
  verifiedAt?: Date;

  @Prop()
  clientSubmissionId?: string;

  @Prop()
  notes?: string;

  @Prop({ required: true })
  createdBy!: string;
}

export type CensusRowDocument = HydratedDocument<CensusRow>;

export const CensusRowSchema = SchemaFactory.createForClass(CensusRow);

CensusRowSchema.index(
  { organizationId: 1, campaignId: 1, blockId: 1, rowCode: 1 },
  { unique: true },
);

CensusRowSchema.index(
  { organizationId: 1, campaignId: 1, verificationStatus: 1 },
);

CensusRowSchema.index(
  { organizationId: 1, campaignId: 1, clientSubmissionId: 1 },
  {
    unique: true,
    name: 'uniq_census_row_offline_submission_per_campaign',
    partialFilterExpression: { clientSubmissionId: { $type: 'string' } },
  },
);

/**
 * A permanent sample plot has a stable identity across monitoring campaigns.
 */
@Schema({ timestamps: true, collection: 'plantation_sample_plots' })
export class SamplePlot {
  @Prop({ required: true, trim: true, index: true })
  organizationId!: string;

  @Prop({ required: true, trim: true })
  blockId!: string;

  @Prop({ required: true, trim: true })
  plotCode!: string;

  @Prop({ required: true, min: 1 })
  areaM2!: number;

  @Prop()
  radiusM?: number;

  @Prop()
  latitude?: number;

  @Prop()
  longitude?: number;

  @Prop({ required: true })
  establishedDate!: Date;

  @Prop({ default: true })
  active!: boolean;

  @Prop()
  notes?: string;

  @Prop({ required: true })
  createdBy!: string;
}

export type SamplePlotDocument = HydratedDocument<SamplePlot>;

export const SamplePlotSchema = SchemaFactory.createForClass(SamplePlot);

SamplePlotSchema.index(
  { organizationId: 1, blockId: 1, plotCode: 1 },
  { unique: true },
);

/**
 * Plot measurements are historical observations.
 * New assessments create new records rather than overwriting old measurements.
 */
@Schema({ timestamps: true, collection: 'plantation_plot_measurements' })
export class PlotMeasurement {
  @Prop({ required: true, trim: true, index: true })
  organizationId!: string;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  plotId!: Types.ObjectId;

  @Prop({ required: true, trim: true })
  blockId!: string;

  @Prop({ required: true })
  measurementDate!: Date;

  @Prop({ required: true, min: 0 })
  treesAssessed!: number;

  @Prop({ required: true, min: 0 })
  livingTrees!: number;

  @Prop({ min: 0 })
  averageHeightM?: number;

  @Prop({ min: 0 })
  averageDbhCm?: number;

  @Prop()
  healthNotes?: string;

  @Prop()
  notes?: string;

  @Prop({ required: true })
  recordedBy!: string;
}

export type PlotMeasurementDocument = HydratedDocument<PlotMeasurement>;

export const PlotMeasurementSchema =
  SchemaFactory.createForClass(PlotMeasurement);

PlotMeasurementSchema.index(
  { organizationId: 1, plotId: 1, measurementDate: -1 },
);

/**
 * An inventory snapshot is an approved, traceable summary.
 * It is not a substitute for the underlying field observations.
 */
@Schema({ timestamps: true, collection: 'plantation_inventory_snapshots' })
export class InventorySnapshot {
  @Prop({ required: true, trim: true, index: true })
  organizationId!: string;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  campaignId!: Types.ObjectId;

  @Prop({ required: true, trim: true })
  blockId!: string;

  @Prop({ required: true })
  asOfDate!: Date;

  @Prop({ required: true, min: 0 })
  originalPositions!: number;

  @Prop({ required: true, min: 0 })
  livingHealthy!: number;

  @Prop({ required: true, min: 0 })
  livingDamaged!: number;

  @Prop({ required: true, min: 0 })
  deadStanding!: number;

  @Prop({ required: true, min: 0 })
  deadFallen!: number;

  @Prop({ required: true, min: 0 })
  missingPositions!: number;

  @Prop({ required: true, min: 0 })
  harvestedPositions!: number;

  @Prop({ required: true, min: 0 })
  otherRemovedPositions!: number;

  @Prop({ required: true, min: 0 })
  livingTrees!: number;

  @Prop({ required: true, min: 0 })
  survivalRatePercent!: number;

  @Prop({ required: true })
  approvedBy!: string;

  @Prop({ required: true })
  approvedAt!: Date;
}

export type InventorySnapshotDocument = HydratedDocument<InventorySnapshot>;

export const InventorySnapshotSchema =
  SchemaFactory.createForClass(InventorySnapshot);

InventorySnapshotSchema.index(
  { organizationId: 1, campaignId: 1, blockId: 1 },
  { unique: true },
);

InventorySnapshotSchema.index(
  { organizationId: 1, blockId: 1, asOfDate: -1 },
);


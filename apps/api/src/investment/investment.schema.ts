import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ timestamps: true, autoIndex: false })
export class InvestmentScenario {
  @Prop({ required: true, trim: true }) scenarioCode!: string;
  @Prop({ required: true, trim: true }) name!: string;
  @Prop({ required: true, index: true }) organizationId!: string;
  @Prop({ required: true, enum: ['eucalyptus','beekeeping','infrastructure','working_capital','other'] }) businessLine!: string;
  @Prop({ required: true }) startDate!: string;
  @Prop({ required: true, min: 1, max: 40 }) horizonYears!: number;
  @Prop({ required: true, min: 0 }) initialInvestmentUgx!: number;
  @Prop({ required: true, min: 0 }) annualOperatingCostUgx!: number;
  @Prop({ required: true, min: 0 }) annualRevenueUgx!: number;
  @Prop({ required: true, min: 0, max: 100 }) annualRevenueGrowthPct!: number;
  @Prop({ required: true, min: 0, max: 100 }) annualCostGrowthPct!: number;
  @Prop({ required: true, min: 0, max: 100 }) discountRatePct!: number;
  @Prop({ required: true, min: 0, max: 100 }) contingencyPct!: number;
  @Prop() residualValueUgx?: number;
  @Prop() assumptions?: string;
  @Prop({ enum: ['draft','reviewed','approved','rejected'], default: 'draft' }) status!: string;
  @Prop({ required: true }) createdBy!: string;
}

export type InvestmentScenarioDocument = HydratedDocument<InvestmentScenario>;
export const InvestmentScenarioSchema = SchemaFactory.createForClass(InvestmentScenario);

// Tenant-scoped uniqueness. Database migration is performed separately.
InvestmentScenarioSchema.index(
  { organizationId: 1, scenarioCode: 1 },
  { unique: true, name: 'organizationId_1_scenarioCode_1' },
);

// Supporting non-unique query indexes.
InvestmentScenarioSchema.index({ organizationId: 1, businessLine: 1, status: 1 });
InvestmentScenarioSchema.index({ organizationId: 1, createdAt: -1 });

@Schema({ timestamps: true, autoIndex: false })
export class InvestmentDecision {
  @Prop({ required: true, trim: true }) decisionCode!: string;
  @Prop({ required: true, index: true }) organizationId!: string;
  @Prop({ required: true }) scenarioId!: string;
  @Prop({ required: true }) decisionDate!: string;
  @Prop({ required: true, enum: ['approved','rejected','deferred','needs_more_evidence'] }) decision!: string;
  @Prop({ required: true }) rationale!: string;
  @Prop() conditions?: string;
  @Prop({ required: true }) recordedBy!: string;
}

export type InvestmentDecisionDocument = HydratedDocument<InvestmentDecision>;
export const InvestmentDecisionSchema = SchemaFactory.createForClass(InvestmentDecision);

// Tenant-scoped uniqueness. Database migration is performed separately.
InvestmentDecisionSchema.index(
  { organizationId: 1, decisionCode: 1 },
  { unique: true, name: 'organizationId_1_decisionCode_1' },
);

InvestmentDecisionSchema.index({ organizationId: 1, decisionDate: -1 });
InvestmentDecisionSchema.index({ organizationId: 1, scenarioId: 1 });

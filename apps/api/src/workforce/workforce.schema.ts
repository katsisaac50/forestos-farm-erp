import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ timestamps: true })
export class FarmWorker {
  @Prop({ required: true, index: true }) organizationId!: string;
  @Prop({ required: true, trim: true }) workerCode!: string;
  @Prop({ required: true, trim: true }) displayName!: string;
  @Prop() contactDetails?: string;
  @Prop({ required: true, enum: ['field_worker','supervisor','contractor','seasonal','other'] }) workerType!: string;
  @Prop({ enum: ['active','inactive','seasonal','on_leave'], default: 'active' }) status!: string;
  @Prop({ min: 0 }) defaultDailyRateUgx?: number;
  @Prop() skillsOrNotes?: string;
  @Prop({ required: true }) createdBy!: string;
}
export type FarmWorkerDocument = HydratedDocument<FarmWorker>;
export const FarmWorkerSchema = SchemaFactory.createForClass(FarmWorker);
FarmWorkerSchema.index({ organizationId: 1, workerCode: 1 }, { unique: true });

@Schema({ timestamps: true })
export class LabourTask {
  @Prop({ required: true, index: true }) organizationId!: string;
  @Prop({ required: true, trim: true }) taskCode!: string;
  @Prop({ required: true, trim: true }) title!: string;
  @Prop({ required: true }) activity!: string;
  @Prop() plantationBlockId?: string;
  @Prop() assignedWorkerCode?: string;
  @Prop({ required: true }) plannedDate!: string;
  @Prop({ enum: ['low','normal','high','urgent'], default: 'normal' }) priority!: string;
  @Prop({ enum: ['assigned','in_progress','submitted','verified','rejected','cancelled'], default: 'assigned' }) status!: string;
  @Prop({ min: 0 }) targetQuantity?: number;
  @Prop() unit?: string;
  @Prop() instructions?: string;
  @Prop() completionNotes?: string;
  @Prop() verifiedBy?: string;
  @Prop() verifiedAt?: string;
  @Prop({ required: true }) createdBy!: string;
}
export type LabourTaskDocument = HydratedDocument<LabourTask>;
export const LabourTaskSchema = SchemaFactory.createForClass(LabourTask);
LabourTaskSchema.index({ organizationId: 1, taskCode: 1 }, { unique: true });
LabourTaskSchema.index({ organizationId: 1, plannedDate: 1, status: 1 });

@Schema({ timestamps: true })
export class LabourEntry {
  @Prop({ required: true, index: true }) organizationId!: string;
  @Prop({ trim: true }) entryCode?: string;
  @Prop({ required: true }) taskId!: string;
  @Prop({ required: true }) workerCode!: string;
  @Prop({ required: true }) workDate!: string;
  @Prop({ required: true, min: 0 }) hoursWorked!: number;
  @Prop({ required: true, min: 0 }) outputQuantity!: number;
  @Prop() outputUnit?: string;
  @Prop({ required: true, min: 0 }) labourCostUgx!: number;
  @Prop() notes?: string;
  @Prop({ required: true }) recordedBy!: string;
}
export type LabourEntryDocument = HydratedDocument<LabourEntry>;
export const LabourEntrySchema = SchemaFactory.createForClass(LabourEntry);
LabourEntrySchema.index({ organizationId: 1, taskId: 1, workDate: 1 });
// Legacy labour entries may not have a reference. New entries always do.
LabourEntrySchema.index(
  { organizationId: 1, entryCode: 1 },
  {
    unique: true,
    name: 'uniq_workforce_labour_entry_reference_per_org',
    partialFilterExpression: { entryCode: { $type: 'string' } },
  },
);
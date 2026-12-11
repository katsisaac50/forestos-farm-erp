import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ManagementTaskDocument = HydratedDocument<ManagementTask>;

@Schema({ timestamps: true, collection: 'managementtasks' })
export class ManagementTask {
  @Prop({ required: true, index: true })
  organizationId!: string;

  @Prop({ required: true, trim: true })
  taskId!: string;

  @Prop({ required: true, trim: true })
  title!: string;

  @Prop({
    required: true,
    enum: ['Forestry', 'Beekeeping', 'Finance', 'Sales', 'Admin', 'Compliance'],
  })
  workstream!: string;

  @Prop({ required: true, trim: true })
  responsiblePerson!: string;

  @Prop({ type: String, index: true })
  responsibleWorkerId?: string;

  @Prop({ required: true })
  dueDate!: Date;

  @Prop({ enum: ['High', 'Medium', 'Low'], default: 'Medium' })
  priority!: string;

  @Prop({
    enum: ['Not started', 'In progress', 'Blocked', 'Completed', 'Cancelled'],
    default: 'Not started',
  })
  status!: string;

  @Prop()
  completedDate?: Date;

  @Prop({ min: 0, default: 0 })
  budgetUgx!: number;

  @Prop({ min: 0, default: 0 })
  actualCostUgx!: number;

  @Prop()
  evidenceReference?: string;

  @Prop()
  notes?: string;

  @Prop({ type: String })
  createdBy?: string;

  @Prop({ type: String })
  updatedBy?: string;

  @Prop({ type: Boolean, default: false, index: true })
  isArchived!: boolean;

  @Prop({ type: Date })
  archivedAt?: Date;

  @Prop({ type: String })
  archivedBy?: string;

  @Prop({ type: String, trim: true })
  archiveReason?: string;

  @Prop({ type: Date })
  restoredAt?: Date;

  @Prop({ type: String })
  restoredBy?: string;
}

export const ManagementTaskSchema = SchemaFactory.createForClass(ManagementTask);

// Scope uniqueness to the org â€” two farms can both have a task called TASK-001.
ManagementTaskSchema.index(
  { organizationId: 1, taskId: 1 },
  { unique: true, name: 'uniq_task_id_per_org' },
);

ManagementTaskSchema.index({ organizationId: 1, status: 1 });
ManagementTaskSchema.index({ organizationId: 1, dueDate: 1 });




// import {Prop,Schema,SchemaFactory} from '@nestjs/mongoose';
// @Schema({timestamps:true}) export class ManagementTask {
//  @Prop({required:true,unique:true,trim:true}) taskId!:string; @Prop({required:true,trim:true}) title!:string;
//  @Prop({required:true,enum:['Forestry','Beekeeping','Finance','Sales','Admin','Compliance']}) workstream!:string;
//  @Prop({required:true,trim:true}) responsiblePerson!:string; @Prop({required:true}) dueDate!:Date;
//  @Prop({enum:['High','Medium','Low'],default:'Medium'}) priority!:string;
//  @Prop({enum:['Not started','In progress','Blocked','Completed','Cancelled'],default:'Not started'}) status!:string;
//  @Prop() completedDate?:Date; @Prop({min:0,default:0}) budgetUgx!:number; @Prop({min:0,default:0}) actualCostUgx!:number;
//  @Prop() evidenceReference?:string; @Prop() notes?:string;
// }
// export const ManagementTaskSchema=SchemaFactory.createForClass(ManagementTask);

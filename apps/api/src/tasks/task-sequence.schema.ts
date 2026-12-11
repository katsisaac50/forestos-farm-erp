import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'tasksequences', timestamps: true })
export class TaskSequence {
  @Prop({ required: true, index: true })
  organizationId!: string;

  @Prop({ required: true })
  key!: string;

  @Prop({ required: true, default: 0, min: 0 })
  value!: number;
}

export const TaskSequenceSchema = SchemaFactory.createForClass(TaskSequence);

TaskSequenceSchema.index(
  { organizationId: 1, key: 1 },
  { unique: true, name: 'uniq_task_sequence_per_org' },
);

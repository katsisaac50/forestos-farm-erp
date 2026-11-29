import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ timestamps: false })
export class JournalSequence {
  @Prop({ required: true, index: true }) organizationId!: string;
  @Prop({ required: true }) year!: number;
  @Prop({ required: true, default: 0 }) lastNumber!: number;
}
export const JournalSequenceSchema = SchemaFactory.createForClass(JournalSequence);
JournalSequenceSchema.index({ organizationId: 1, year: 1 }, { unique: true });
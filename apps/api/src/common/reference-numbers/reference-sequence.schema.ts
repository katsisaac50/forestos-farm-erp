import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'referencesequences', timestamps: true, versionKey: false, autoIndex: false })
export class ReferenceSequence {
  @Prop({ required: true, index: true })
  organizationId!: string;

  @Prop({ required: true, trim: true })
  documentType!: string;

  @Prop({ required: true, min: 2000, max: 9999 })
  year!: number;

  @Prop({ required: true, default: 0, min: 0 })
  lastNumber!: number;
}

export const ReferenceSequenceSchema = SchemaFactory.createForClass(ReferenceSequence);

ReferenceSequenceSchema.index(
  { organizationId: 1, documentType: 1, year: 1 },
  { unique: true, name: 'uniq_reference_sequence_org_type_year' },
);

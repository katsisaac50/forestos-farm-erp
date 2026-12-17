import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/**
 * A durable record that a named consumer completed an event.
 *
 * The record and the consumer's database effects must be committed
 * in the same MongoDB transaction.
 */
export type IntegrationInboxDocument =
  HydratedDocument<IntegrationInboxRecord>;

@Schema({
  timestamps: true,
  versionKey: false,
  collection: 'integration_inbox',
  autoIndex: false,
})
export class IntegrationInboxRecord {
  @Prop({ required: true, trim: true, maxlength: 128 })
  organizationId!: string;

  @Prop({ required: true, trim: true, maxlength: 160 })
  eventId!: string;

  @Prop({ required: true, trim: true, maxlength: 120 })
  consumerName!: string;

  @Prop({ required: true, trim: true, maxlength: 160 })
  eventType!: string;

  @Prop({ required: true, min: 1, max: 1000000 })
  schemaVersion!: number;

  @Prop({ required: true, trim: true, maxlength: 100 })
  sourceModule!: string;

  @Prop({ required: true })
  processedAt!: Date;
}

export const IntegrationInboxRecordSchema =
  SchemaFactory.createForClass(IntegrationInboxRecord);

/**
 * One successful processing record per tenant, event and consumer.
 * Install this index through a controlled database migration.
 */
IntegrationInboxRecordSchema.index(
  { organizationId: 1, eventId: 1, consumerName: 1 },
  {
    unique: true,
    name: 'uq_integration_inbox_org_event_consumer',
  },
);

IntegrationInboxRecordSchema.index(
  { organizationId: 1, processedAt: -1 },
  { name: 'ix_integration_inbox_org_processed' },
);

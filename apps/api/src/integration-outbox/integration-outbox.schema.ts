import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';

export type IntegrationOutboxDocument =
  HydratedDocument<IntegrationOutboxEvent>;

export const INTEGRATION_OUTBOX_STATUSES = [
  'pending',
  'processing',
  'delivered',
  'failed',
  'dead_letter',
] as const;

export type IntegrationOutboxStatus =
  (typeof INTEGRATION_OUTBOX_STATUSES)[number];

/**
 * Durable enterprise integration event.
 *
 * Events are created by domain services inside the same MongoDB
 * transaction as the business operation that produced them.
 *
 * Automatic index creation is deliberately disabled. The compound
 * tenant/idempotency index must be installed through an approved,
 * controlled database migration.
 */
@Schema({
  timestamps: true,
  versionKey: false,
  collection: 'integration_outbox',
  autoIndex: false,
})
export class IntegrationOutboxEvent {
  @Prop({ required: true, trim: true, maxlength: 128 })
  organizationId!: string;

  @Prop({ required: true, trim: true, maxlength: 160 })
  eventId!: string;

  @Prop({ required: true, trim: true, maxlength: 160 })
  eventType!: string;

  @Prop({ required: true, min: 1, max: 1000000 })
  schemaVersion!: number;

  @Prop({ required: true, trim: true, maxlength: 100 })
  aggregateType!: string;

  @Prop({ required: true, trim: true, maxlength: 160 })
  aggregateId!: string;

  @Prop({ required: true, trim: true, maxlength: 100 })
  sourceModule!: string;

  @Prop({ trim: true, maxlength: 160 })
  sourceRecordId?: string;

  @Prop({ required: true, trim: true, maxlength: 160 })
  correlationId!: string;

  @Prop({ trim: true, maxlength: 160 })
  causationId?: string;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  payload!: Record<string, unknown>;

  @Prop({
    type: String,
    required: true,
    enum: INTEGRATION_OUTBOX_STATUSES,
    default: 'pending',
    index: true,
  })
  status!: IntegrationOutboxStatus;

  @Prop({ type: Number, required: true, default: 0, min: 0 })
  attemptCount!: number;

  @Prop({ type: Date, required: true, index: true })
  availableAt!: Date;

  @Prop({ type: String })
  lockedBy?: string;

  @Prop({ type: String })
  lockToken?: string;

  @Prop({ type: Date })
  lockUntil?: Date;

  @Prop({ type: String, maxlength: 2000 })
  lastError?: string;

  @Prop({ type: Date })
  deliveredAt?: Date;

  @Prop({ required: true, trim: true, maxlength: 160 })
  createdBy!: string;

  @Prop({ type: Date, required: true })
  occurredAt!: Date;
}

export const IntegrationOutboxEventSchema =
  SchemaFactory.createForClass(IntegrationOutboxEvent);

// Required idempotency boundary. Install through an approved migration.
IntegrationOutboxEventSchema.index(
  { organizationId: 1, eventId: 1 },
  { unique: true },
);

// Supports future ordered delivery and operational inspection.
IntegrationOutboxEventSchema.index({
  status: 1,
  availableAt: 1,
  createdAt: 1,
});

IntegrationOutboxEventSchema.index({
  organizationId: 1,
  aggregateType: 1,
  aggregateId: 1,
  createdAt: 1,
});

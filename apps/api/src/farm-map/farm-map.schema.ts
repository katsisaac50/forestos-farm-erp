import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type FarmMapFeatureDocument = HydratedDocument<FarmMapFeature>;
export type FarmMapFeatureType = 'block' | 'hive' | 'inspection_point' | 'access_point' | 'other';

@Schema({ timestamps: true, collection: 'farm_map_features' })
export class FarmMapFeature {
  @Prop({ required: true, index: true, enum: ['block', 'hive', 'inspection_point', 'access_point', 'other'] })
  featureType!: FarmMapFeatureType;

  @Prop({ required: true, enum: ['Point', 'Polygon'] })
  geometryType!: 'Point' | 'Polygon';

  // GeoJSON coordinates: [longitude, latitude].
  @Prop({ type: Object, required: true })
  geometry!: { type: 'Point' | 'Polygon'; coordinates: any };

  @Prop({ required: true, trim: true, maxlength: 100 })
  label!: string;

  // Every new record is tenant-owned. Legacy rows remain nullable until reconciled.
  @Prop({ required: false, index: true })
  organizationId?: string;

  // Canonical relationship to Plantation._id. Present for newly created block polygons.
  @Prop({ type: Types.ObjectId, ref: 'Plantation', required: false, index: true })
  plantationId?: Types.ObjectId;

  // Snapshot of Plantation.blockId for search/display; server-derived on new writes.
  @Prop({ trim: true, maxlength: 40, index: true })
  blockCode?: string;

  // Spatial/field-recorded acreage; intentionally separate from Plantation.areaAcres.
  @Prop({ min: 0, max: 100000 })
  areaAcres?: number;

  @Prop({ trim: true, maxlength: 500 })
  notes?: string;

  @Prop({ required: true, enum: ['manual', 'gps', 'imported'] })
  source!: 'manual' | 'gps' | 'imported';

  @Prop({ required: true })
  createdBy!: string;

  @Prop({ type: String, enum: ['partial', 'complete'], default: 'partial', index: true })
  coverageStatus!: 'partial' | 'complete';

  @Prop({ default: 1, min: 1 })
  revision!: number;

  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  boundaryHistory!: Array<{
    revision: number;
    geometry: { type: 'Polygon'; coordinates: any };
    areaAcres?: number;
    notes?: string;
    changedBy: string;
    changedAt: Date;
    reason: string;
  }>;

  @Prop({ default: 'active', enum: ['active', 'archived'], index: true })
  status!: 'active' | 'archived';
}

export const FarmMapFeatureSchema = SchemaFactory.createForClass(FarmMapFeature);

// A plantation block may have only one active primary polygon in an organisation.
// Legacy unlinked rows do not participate in this constraint.
FarmMapFeatureSchema.index(
  { organizationId: 1, plantationId: 1 },
  {
    unique: true,
    name: 'uniq_active_primary_map_boundary_per_plantation',
    partialFilterExpression: {
      organizationId: { $exists: true },
      featureType: 'block',
      status: 'active',
      plantationId: { $exists: true },
    },
  },
);
FarmMapFeatureSchema.index({ organizationId: 1, status: 1, createdAt: -1 });

import {
  IsIn,
  IsBoolean,
  IsMongoId,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsNotEmpty,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateFarmMapFeatureDto {
  @IsIn(['block', 'hive', 'inspection_point', 'access_point', 'other'])
  featureType!: 'block' | 'hive' | 'inspection_point' | 'access_point' | 'other';

  @IsIn(['Point', 'Polygon'])
  geometryType!: 'Point' | 'Polygon';

  @IsObject()
  geometry!: { type: 'Point' | 'Polygon'; coordinates: any };

  @IsString()
  @MaxLength(100)
  label!: string;

  // Required by the service for block polygons; ignored for non-block features.
  @IsOptional()
  @IsMongoId()
  plantationId?: string;

  // Retained only as a read-compatible legacy snapshot. New block writes derive it.
  @IsOptional()
  @IsString()
  @MaxLength(40)
  blockCode?: string;

  // Spatial/field-recorded area only. Never overwrites Plantation.areaAcres.
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100000)
  areaAcres?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsIn(['manual', 'gps', 'imported'])
  source!: 'manual' | 'gps' | 'imported';
}


export class UpdateFarmMapBoundaryDto {
  @IsObject()
  geometry!: { type: 'Polygon'; coordinates: any };

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100000)
  areaAcres?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsString()
  @MaxLength(500)
  reason!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  expectedRevision!: number;

  @IsOptional()
  @IsBoolean()
  completeBoundary?: boolean;
}

export class RestoreFarmMapBoundaryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  expectedRevision!: number;
}

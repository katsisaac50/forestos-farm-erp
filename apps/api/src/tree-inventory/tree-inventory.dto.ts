import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  Max,
  MinLength,
  ValidateNested,
} from 'class-validator';

export const CENSUS_METHODOLOGIES = [
  'full_census',
  'sample_survey',
  'verification',
] as const;

export class CreatePlantingCohortDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  blockId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  cohortCode!: string;

  @IsDateString()
  plantingDate!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  species!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  cloneOrProvenance!: string;

  @IsInt()
  @Min(0)
  plantedTrees!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  plannedTrees?: number;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0.01)
  rowSpacingM?: number;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0.01)
  treeSpacingM?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class CreateCensusCampaignDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  campaignCode!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(150)
  campaignName!: string;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsString({ each: true })
  blockIds!: string[];

  @IsDateString()
  censusDate!: string;

  @IsOptional()
  @IsDateString()
  plannedStartDate?: string;

  @IsOptional()
  @IsDateString()
  plannedEndDate?: string;

  @IsIn(CENSUS_METHODOLOGIES)
  methodology!: (typeof CENSUS_METHODOLOGIES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class CreatePlantationRowDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  blockId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class CreateCensusRowDto {
  @IsOptional()
  @IsMongoId()
  plantationRowId?: string;
  @IsMongoId()
  campaignId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  blockId!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  rowCode?: string;

  @IsInt()
  @Min(0)
  originalPositions!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  livingHealthy?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  livingDamaged?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  deadStanding?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  deadFallen?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  missingPositions?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  harvestedPositions?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  otherRemovedPositions?: number;

  @IsDateString()
  surveyDate!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  clientSubmissionId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class CreateSamplePlotDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  blockId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  plotCode!: string;

  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0.01)
  areaM2!: number;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0.01)
  radiusM?: number;

    @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude?: number;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude?: number;

  @IsDateString()
  establishedDate!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class CreatePlotMeasurementDto {
  @IsMongoId()
  plotId!: string;

  @IsDateString()
  measurementDate!: string;

  @IsInt()
  @Min(1)
  treesAssessed!: number;

  @IsInt()
  @Min(0)
  livingTrees!: number;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  averageHeightM?: number;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  averageDbhCm?: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  healthNotes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

import {
  MORTALITY_CONDITIONS,
  MORTALITY_CAUSES,
  REPLANTING_REASONS,
} from './tree-inventory.schema';

export class CreateMortalityObservationDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  blockId!: string;

  @IsOptional()
  @IsMongoId()
  cohortId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  rowCode?: string;

  @IsDateString()
  observedDate!: string;

  @IsInt()
  @Min(1)
  treesAffected!: number;

  @IsIn(MORTALITY_CONDITIONS)
  condition!: (typeof MORTALITY_CONDITIONS)[number];

  @IsOptional()
  @IsIn(MORTALITY_CAUSES)
  suspectedCause?: (typeof MORTALITY_CAUSES)[number];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  evidenceRefs?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(120)
  clientSubmissionId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class CreateReplantingEventDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  eventCode!: string;

  @IsOptional()
  @IsMongoId()
  sourceCohortId?: string;

  @IsOptional()
  @IsMongoId()
  mortalityObservationId?: string;

  @IsIn(REPLANTING_REASONS)
  reason!: (typeof REPLANTING_REASONS)[number];

  @ValidateNested()
  @Type(() => CreatePlantingCohortDto)
  newCohort!: CreatePlantingCohortDto;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  clientSubmissionId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
@IsNumber({ allowNaN: false, allowInfinity: false })
@Min(-90)
@Max(90)
latitude?: number;

@IsOptional()
@IsNumber({ allowNaN: false, allowInfinity: false })
@Min(-180)
@Max(180)
longitude?: number;
}

export class RejectCensusRowDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;
}

export class RejectCensusCampaignDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;
}

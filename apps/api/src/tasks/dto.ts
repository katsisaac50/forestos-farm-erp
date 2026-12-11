import {
  IsDateString,
  IsIn,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  MinLength,
  MaxLength,
} from 'class-validator';

export class CreateTaskDto {
  @IsString()
  title!: string;

  @IsIn(['Forestry', 'Beekeeping', 'Finance', 'Sales', 'Admin', 'Compliance'])
  workstream!: string;

  @IsMongoId()
  responsibleWorkerId!: string;

  @IsDateString()
  dueDate!: string;

  @IsOptional()
  @IsIn(['High', 'Medium', 'Low'])
  priority?: string;

  @IsOptional()
  @IsIn(['Not started', 'In progress', 'Blocked', 'Completed', 'Cancelled'])
  status?: string;

  @IsOptional()
  @IsDateString()
  completedDate?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  budgetUgx?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  actualCostUgx?: number;

  @IsOptional()
  @IsString()
  evidenceReference?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateTaskDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsIn(['Forestry', 'Beekeeping', 'Finance', 'Sales', 'Admin', 'Compliance'])
  workstream?: string;

  @IsOptional()
  @IsMongoId()
  responsibleWorkerId?: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsIn(['High', 'Medium', 'Low'])
  priority?: string;

  @IsOptional()
  @IsIn(['Not started', 'In progress', 'Blocked', 'Completed', 'Cancelled'])
  status?: string;

  @IsOptional()
  @IsDateString()
  completedDate?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  budgetUgx?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  actualCostUgx?: number;

  @IsOptional()
  @IsString()
  evidenceReference?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
export class ArchiveTaskDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
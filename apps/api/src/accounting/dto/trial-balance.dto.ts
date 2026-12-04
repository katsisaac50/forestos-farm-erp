import { IsISO8601, IsOptional, IsString } from 'class-validator';

export class TrialBalanceQueryDto {
  @IsISO8601()
  from!: string;         // YYYY-MM-DD

  @IsISO8601()
  to!: string;           // YYYY-MM-DD (inclusive)

  @IsOptional()
  @IsString()
  businessLine?: string; // optional dimension filter
}
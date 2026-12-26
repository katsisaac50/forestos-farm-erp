import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { HarvestController } from './harvest.controller';
import { HarvestService } from './harvest.service';
import {
  HarvestPlan,
  HarvestPlanSchema,
  TimberQuote,
  TimberQuoteSchema,
  HarvestCost,
  HarvestCostSchema,
} from './harvest.schema';
import { Plantation, PlantationSchema } from '../plantations/plantation.schema';
import { AuditModule } from '../audit/audit.module';
import { OrganizationsModule } from '../organizations/organizations.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: HarvestPlan.name, schema: HarvestPlanSchema },
      { name: TimberQuote.name, schema: TimberQuoteSchema },
      { name: HarvestCost.name, schema: HarvestCostSchema },
      { name: Plantation.name, schema: PlantationSchema },
    ]),
    AuditModule,
    OrganizationsModule,
  ],
  controllers: [HarvestController],
  providers: [HarvestService],
})
export class HarvestModule {}
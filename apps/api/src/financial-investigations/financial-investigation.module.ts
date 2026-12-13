import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../audit/audit.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import {
  FinancialInvestigation,
  FinancialInvestigationSchema,
} from './financial-investigation.schema';
import { FinancialInvestigationController } from './financial-investigation.controller';
import { FinancialInvestigationService } from './financial-investigation.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      {
        name: FinancialInvestigation.name,
        schema: FinancialInvestigationSchema,
      },
    ]),
    AuditModule,
    OrganizationsModule,
  ],
  controllers: [FinancialInvestigationController],
  providers: [FinancialInvestigationService],
})
export class FinancialInvestigationModule {}
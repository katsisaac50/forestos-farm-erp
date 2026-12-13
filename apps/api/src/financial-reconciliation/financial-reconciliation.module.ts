import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../audit/audit.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import {
  FinancialReconciliation,
  FinancialReconciliationSchema,
} from './financial-reconciliation.schema';
import { FinancialReconciliationController } from './financial-reconciliation.controller';
import { FinancialReconciliationService } from './financial-reconciliation.service';
import { FinanceTransaction, FinanceTransactionSchema } from '../finance/finance.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: FinancialReconciliation.name, schema: FinancialReconciliationSchema },
      { name: FinanceTransaction.name, schema: FinanceTransactionSchema },
    ]),
    AuditModule,
    OrganizationsModule,
  ],
  controllers: [FinancialReconciliationController],
  providers: [FinancialReconciliationService],
})
export class FinancialReconciliationModule {}
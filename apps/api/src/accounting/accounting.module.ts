import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  AccountingPeriod, AccountingPeriodSchema,
  ChartOfAccount, ChartOfAccountSchema,
  JournalEntry, JournalEntrySchema,
  JournalLine, JournalLineSchema,
} from './accounting.schema';
import { JournalSequence, JournalSequenceSchema } from './journal-sequence.schema';
import { FinanceTransaction, FinanceTransactionSchema } from '../finance/finance.schema';
import { PostingService } from './posting.service';
import { TrialBalanceService } from './trial-balance.service';
import { BackfillService } from './backfill.service';
import { FinancialReportsService } from './financial-reports.service';
import { PeriodsService } from './periods.service';
import { JournalEntriesService } from './journal-entries.service';
import { FinanceGlAdapter } from './finance-gl-adapter.service';
import { ApiaryGlService } from '../apiary/apiary-gl.service';
import { AccountingController } from './accounting.controller';
import { OrganizationsModule } from '../organizations/organizations.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ChartOfAccount.name, schema: ChartOfAccountSchema },
      { name: AccountingPeriod.name, schema: AccountingPeriodSchema },
      { name: JournalEntry.name, schema: JournalEntrySchema },
      { name: JournalSequence.name, schema: JournalSequenceSchema },
      { name: JournalLine.name, schema: JournalLineSchema },
      { name: FinanceTransaction.name, schema: FinanceTransactionSchema },
    ]),
    OrganizationsModule,
  ],
  controllers: [AccountingController],
  providers: [
    PostingService,
    TrialBalanceService,
    FinancialReportsService,
    PeriodsService,
    JournalEntriesService,
    BackfillService,
    FinanceGlAdapter,
    ApiaryGlService,
  ],
  exports: [
    PostingService,
    TrialBalanceService,
    FinancialReportsService,
    PeriodsService,
    FinanceGlAdapter,
    ApiaryGlService,
    MongooseModule,
  ],
})
export class AccountingModule {}
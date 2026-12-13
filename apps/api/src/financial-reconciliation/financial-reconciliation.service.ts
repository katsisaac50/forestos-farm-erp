import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { UnitOfWork } from '../common/unit-of-work';
import {
  OrganizationContext,
  requireOrganizationContext,
} from '../organizations/organization-context';
import { organizationFilter } from '../organizations/organization-scope';
import { FinancialReconciliation } from './financial-reconciliation.schema';
import { CreateReconciliationDto } from './dto';
import { FinanceTransaction } from '../finance/finance.schema';

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

@Injectable()
export class FinancialReconciliationService {
  constructor(
    @InjectModel(FinancialReconciliation.name)
    private readonly reconciliations: Model<FinancialReconciliation>,
    @InjectModel(FinanceTransaction.name)
    private readonly transactions: Model<FinanceTransaction>,
    private readonly audit: AuditService,
    private readonly uow: UnitOfWork,
  ) {}

  private actorEmail(user: any): string {
    const email = typeof user?.email === 'string'
      ? user.email.trim().toLowerCase()
      : '';

    if (!email) {
      throw new BadRequestException('Authenticated user email is missing');
    }

    return email;
  }

  private safeDto(dto: any): Record<string, any> {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException('A valid request body is required');
    }

    const allowedFields = [
      'accountName',
      'accountType',
      'month',
      'openingBalanceUgx',
      'statementClosingBalanceUgx',
      'statementIncomeUgx',
      'statementExpenseUgx',
      'notes',
    ] as const;

    const safe: Record<string, any> = {};
    for (const field of allowedFields) {
      if (Object.prototype.hasOwnProperty.call(dto, field)) {
        safe[field] = dto[field];
      }
    }

    return safe;
  }

  private validateMonth(month: string): void {
    if (typeof month !== 'string' || !MONTH_PATTERN.test(month)) {
      throw new BadRequestException('month must use YYYY-MM format');
    }
  }

  async list(month: string | undefined, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);

    if (month !== undefined) {
      this.validateMonth(month);
    }

    return this.reconciliations
      .find(organizationFilter(context, month ? { month } : {}))
      .sort({ month: -1, accountName: 1 })
      .limit(300)
      .lean();
  }

  async create(
    dto: CreateReconciliationDto,
    user: any,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);
    const safe = this.safeDto(dto);

    this.validateMonth(safe.month);

    if (typeof safe.accountName !== 'string' || !safe.accountName.trim()) {
      throw new BadRequestException('accountName is required');
    }

    const amountFields = [
      'openingBalanceUgx',
      'statementClosingBalanceUgx',
      'statementIncomeUgx',
      'statementExpenseUgx',
    ];

    for (const field of amountFields) {
      const value = safe[field];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new BadRequestException(`${field} must be a non-negative finite number`);
      }
    }

    const [year, monthNumber] = safe.month.split('-').map(Number);
    const start = new Date(Date.UTC(year, monthNumber - 1, 1));
    const end = new Date(Date.UTC(year, monthNumber, 1));

    const expectedClosingBalanceUgx =
      safe.openingBalanceUgx +
      safe.statementIncomeUgx -
      safe.statementExpenseUgx;

    const closingDifferenceUgx =
      safe.statementClosingBalanceUgx - expectedClosingBalanceUgx;

    const difference = Math.abs(closingDifferenceUgx) > 1;

    return this.uow.run(async (session: ClientSession) => {
      const duplicate = await this.reconciliations
        .findOne(organizationFilter(context, {
          accountName: safe.accountName.trim(),
          month: safe.month,
        }))
        .session(session)
        .lean();

      if (duplicate) {
        throw new ConflictException(
          'A reconciliation already exists for this account and month',
        );
      }

      const rows = await this.transactions
        .find(organizationFilter(context, {
          date: { $gte: start, $lt: end },
        }))
        .session(session)
        .lean();

      const ledgerIncomeUgx = rows
        .filter((row: any) => row.direction === 'Income')
        .reduce(
          (sum: number, row: any) => sum + (Number(row.amountUgx) || 0),
          0,
        );

      const ledgerExpenseUgx = rows
        .filter((row: any) => row.direction === 'Expense')
        .reduce(
          (sum: number, row: any) => sum + (Number(row.amountUgx) || 0),
          0,
        );

      const [record] = await this.reconciliations.create(
        [{
          ...safe,
          accountName: safe.accountName.trim(),
          organizationId: context.organizationId,
          ledgerIncomeUgx,
          ledgerExpenseUgx,
          expectedClosingBalanceUgx,
          closingDifferenceUgx,
          status: difference ? 'Difference found' : 'Matched',
          preparedBy: actorEmail,
          reviewed: false,
        }],
        { session },
      );

      await this.audit.recordForTenant(
        {
          tenantId: context.organizationId,
          actorEmail,
        },
        'created',
        'financial_reconciliation',
        String(record._id),
        `Created financial reconciliation for ${safe.accountName.trim()} (${safe.month})`,
        {
          organizationId: context.organizationId,
          month: safe.month,
          accountName: safe.accountName.trim(),
          status: difference ? 'Difference found' : 'Matched',
        },
        session,
      );

      return record;
    });
  }

  async review(
    id: string,
    user: any,
    notes: string | undefined,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);

    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid reconciliation record ID');
    }

    return this.uow.run(async (session: ClientSession) => {
      const record = await this.reconciliations
        .findOne(organizationFilter(context, { _id: id }))
        .session(session);

      if (!record) {
        throw new NotFoundException('Reconciliation record not found');
      }

      record.reviewed = true;
      record.reviewedBy = actorEmail;
      record.reviewedAt = new Date();

      if (typeof notes === 'string' && notes.trim()) {
        record.notes = [
          record.notes,
          `Review: ${notes.trim()}`,
        ].filter(Boolean).join(' | ');
      }

      if (record.status === 'Difference found') {
        record.status = 'Needs review';
      }

      await record.save({ session });

      await this.audit.recordForTenant(
        {
          tenantId: context.organizationId,
          actorEmail,
        },
        'reviewed',
        'financial_reconciliation',
        String(record._id),
        `Reviewed financial reconciliation ${record.accountName} (${record.month})`,
        {
          organizationId: context.organizationId,
          month: record.month,
          accountName: record.accountName,
          status: record.status,
        },
        session,
      );

      return record.toObject();
    });
  }
}
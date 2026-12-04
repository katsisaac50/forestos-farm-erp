import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, PipelineStage, Types } from 'mongoose';
import { ChartOfAccount, JournalEntry, JournalLine } from './accounting.schema';
import { OrganizationContext, requireOrganizationContext } from '../organizations/organization-context';

export type TrialBalanceRow = {
  accountCode: string;
  accountName: string;
  accountType: string;
  normalSide: 'debit' | 'credit';
  opening: number;         // signed with normalSide convention
  periodDebit: number;
  periodCredit: number;
  closing: number;         // signed with normalSide convention
};

export type TrialBalanceReport = {
  organizationId: string;
  from: string;
  to: string;
  businessLine?: string;
  rows: TrialBalanceRow[];
  totals: {
    debit: number;
    credit: number;
    isBalanced: boolean;
  };
  generatedAt: string;
};

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    @InjectModel(ChartOfAccount.name) private accounts: Model<ChartOfAccount>,
    @InjectModel(JournalLine.name) private lines: Model<JournalLine>,
    @InjectModel(JournalEntry.name) private entries: Model<JournalEntry>,
  ) {}

  async trialBalance(
    rawContext: OrganizationContext,
    from: string,
    to: string,
    businessLine?: string,
  ): Promise<TrialBalanceReport> {
    const context = requireOrganizationContext(rawContext);

    const fromDate = this.parseDate(from, 'from');
    const toDate = this.parseDate(to, 'to');
    if (fromDate > toDate) {
      throw new BadRequestException('from must be ≤ to');
    }

    // Widen "to" to end-of-day so the last date's entries are included.
    const toEndOfDay = new Date(toDate);
    toEndOfDay.setUTCHours(23, 59, 59, 999);

    // All accounts for this org — we show zero rows too so the report is complete.
    const accountList = await this.accounts
      .find({ organizationId: context.organizationId })
      .sort({ code: 1 })
      .lean();
    if (accountList.length === 0) {
      throw new BadRequestException(
        'No chart of accounts found for this organization',
      );
    }

    const lineMatch: any = { organizationId: context.organizationId };
    if (businessLine) lineMatch.businessLine = businessLine;

    // Aggregate all lines with their entry's date joined in.
    const pipeline: PipelineStage[] = [
      { $match: lineMatch },
      {
        $lookup: {
          from: 'journalentries',
          localField: 'journalEntryId',
          foreignField: '_id',
          as: 'entry',
        },
      },
      { $unwind: '$entry' },
      { $match: { 'entry.organizationId': context.organizationId } },
      {
        $project: {
          accountCode: 1,
          debit: 1,
          credit: 1,
          date: '$entry.date',
        },
      },
    ];

    const allLines = await this.lines.aggregate(pipeline).exec();

    // Group by account code with opening / period splits.
    type Bucket = { opening: number; periodDebit: number; periodCredit: number };
    const buckets = new Map<string, Bucket>();

    for (const l of allLines) {
      const code = String(l.accountCode);
      if (!buckets.has(code)) {
        buckets.set(code, { opening: 0, periodDebit: 0, periodCredit: 0 });
      }
      const bucket = buckets.get(code)!;
      const debit = Number(l.debit ?? 0);
      const credit = Number(l.credit ?? 0);
      const entryDate = new Date(l.date);

      if (entryDate < fromDate) {
        bucket.opening += debit - credit;              // signed by convention later
      } else if (entryDate <= toEndOfDay) {
        bucket.periodDebit += debit;
        bucket.periodCredit += credit;
      }
      // entries after `to` are ignored
    }

    const rows: TrialBalanceRow[] = [];
    let totalDebit = 0;
    let totalCredit = 0;
    let totalOpeningSigned = 0;
    let totalClosingSigned = 0;

    for (const acc of accountList) {
      const bucket = buckets.get(acc.code) ?? {
        opening: 0,
        periodDebit: 0,
        periodCredit: 0,
      };

      // `opening` in the bucket is (debit − credit) from prior periods.
      // Convert to signed value matching normalSide:
      //   for debit-normal accounts, signed = raw
      //   for credit-normal accounts, signed = −raw
      const openSigned =
        acc.normalSide === 'debit' ? bucket.opening : -bucket.opening;

      const periodNet = bucket.periodDebit - bucket.periodCredit;
      const closingSigned =
        acc.normalSide === 'debit' ? openSigned + periodNet : openSigned - periodNet;

      rows.push({
        accountCode: acc.code,
        accountName: acc.name,
        accountType: acc.type,
        normalSide: acc.normalSide as 'debit' | 'credit',
        opening: this.round2(openSigned),
        periodDebit: this.round2(bucket.periodDebit),
        periodCredit: this.round2(bucket.periodCredit),
        closing: this.round2(closingSigned),
      });

      totalDebit += bucket.periodDebit;
      totalCredit += bucket.periodCredit;
      totalOpeningSigned += openSigned;
      totalClosingSigned += closingSigned;
    }

    const roundedDebit = this.round2(totalDebit);
    const roundedCredit = this.round2(totalCredit);

    // Balance invariant: total period debits must equal total credits.
    if (Math.abs(roundedDebit - roundedCredit) > 0.005) {
      this.logger.error(
        `Trial balance out of balance for org ${context.organizationId} ` +
        `${from}→${to}: Dr ${roundedDebit} ≠ Cr ${roundedCredit}`,
      );
      throw new BadRequestException(
        'Trial balance is out of balance — investigate journal entries before running this report.',
      );
    }

    // Rounding check for opening / closing sums too.
    if (Math.abs(totalOpeningSigned) > 0.005) {
      this.logger.warn(
        `Opening balance sum is non-zero (${totalOpeningSigned}) — normal for mixed-normalSide ledgers; verify manually.`,
      );
    }
    if (Math.abs(totalClosingSigned) > 0.005) {
      this.logger.warn(
        `Closing balance sum is non-zero (${totalClosingSigned}) — verify manually.`,
      );
    }

    return {
      organizationId: context.organizationId,
      from,
      to,
      businessLine,
      rows,
      totals: {
        debit: roundedDebit,
        credit: roundedCredit,
        isBalanced: Math.abs(roundedDebit - roundedCredit) <= 0.005,
      },
      generatedAt: new Date().toISOString(),
    };
  }

  // ── private ──

  private parseDate(s: string, name: string): Date {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      throw new BadRequestException(`${name} must be YYYY-MM-DD`);
    }
    const [y, m, d] = s.split('-').map(Number);
    const parsed = new Date(Date.UTC(y, m - 1, d));
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.getUTCFullYear() !== y ||
      parsed.getUTCMonth() !== m - 1 ||
      parsed.getUTCDate() !== d
    ) {
      throw new BadRequestException(`${name} is not a valid calendar date`);
    }
    return parsed;
  }

  private round2(n: number): number {
    return Math.round(n * 100) / 100;
  }
}
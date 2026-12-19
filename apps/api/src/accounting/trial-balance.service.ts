import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';
import { ChartOfAccount, JournalEntry, JournalLine } from './accounting.schema';
import { OrganizationContext, requireOrganizationContext } from '../organizations/organization-context';
import { organizationFilter } from '../organizations/organization-scope';


export type TrialBalanceRow = {
  accountId: string;
  accountCode: string;
  accountName: string;
  accountType: string;
  normalSide: 'debit' | 'credit';
  /** Signed pre-period balance: positive = on normal side. */
  opening: number;
  /** Activity debit within [from, to]. */
  debit: number;
  /** Activity credit within [from, to]. */
  credit: number;
  /** Signed net change: debit - credit (raw). */
  net: number;
  /** Signed closing balance: positive = on normal side. */
  closing: number;
};

export type TrialBalanceReport = {
  organizationId: string;
  from: string | null;
  to: string | null;
  businessLine?: string;
  generatedAt: string;
  rows: TrialBalanceRow[];
  totals: {
    opening: number;
    debit: number;
    credit: number;
    closing: number;
    difference: number;
  };
  balanced: boolean;
};

/**
 * The canonical aggregation over the ledger.
 * Every other financial report (P&L, balance sheet, cash flow) uses this
 * so that reports cannot silently diverge from each other.
 */
@Injectable()
export class TrialBalanceService {
  constructor(
    @InjectModel(JournalEntry.name) private entries: Model<JournalEntry>,
    @InjectModel(JournalLine.name) private lines: Model<JournalLine>,
    @InjectModel(ChartOfAccount.name) private accounts: Model<ChartOfAccount>,
  ) {}

  async generate(
  rawContext: OrganizationContext,
  from?: Date,
  to?: Date,
  businessLine?: string,
  session?: ClientSession,
): Promise<TrialBalanceReport> {
    const context = requireOrganizationContext(rawContext);

    const baseEntryFilter: Record<string, unknown> = {
      organizationId: context.organizationId,
      posted: true,
      voided: false,
    };

    const openingEntryIds: any[] = from
  ? ((await this.entries
      .find({ ...baseEntryFilter, date: { $lt: from } })
      .session(session ?? null)
      .distinct('_id')) as any[])
  : [];

    const dateFilter: Record<string, Date> = {};
    if (from) dateFilter.$gte = from;
    if (to) dateFilter.$lte = to;
    const periodEntryIds: any[] = (await this.entries
  .find({ ...baseEntryFilter, ...(from || to ? { date: dateFilter } : {}) })
  .session(session ?? null)
  .distinct('_id')) as any[];

    let openingAgg: any[];
let periodAgg: any[];

if (session) {
  // MongoDB transactions do not support parallel operations
  // on the same session.
  openingAgg = await this.aggregateLines(
    context,
    openingEntryIds,
    businessLine,
    session,
  );

  periodAgg = await this.aggregateLines(
    context,
    periodEntryIds,
    businessLine,
    session,
  );
} else {
  [openingAgg, periodAgg] = await Promise.all([
    this.aggregateLines(context, openingEntryIds, businessLine),
    this.aggregateLines(context, periodEntryIds, businessLine),
  ]);
}

    const openingByAccount = new Map((openingAgg as any[]).map((a) => [String(a._id), a]));
    const periodByAccount = new Map((periodAgg as any[]).map((a) => [String(a._id), a]));

    const accounts = await this.accounts.find(organizationFilter(context)).lean();
    const byId = new Map(accounts.map((a) => [String(a._id), a]));

    const allIds = new Set<string>([
      ...openingByAccount.keys(),
      ...periodByAccount.keys(),
    ]);

    const rows: TrialBalanceRow[] = [];
    let totalOpening = 0;
    let totalDebit = 0;
    let totalCredit = 0;
    let totalClosing = 0;

    for (const id of allIds) {
      const meta = byId.get(id);
      if (!meta) continue;

      const o = (openingByAccount.get(id) as any) ?? { debit: 0, credit: 0 };
      const p = (periodByAccount.get(id) as any) ?? { debit: 0, credit: 0 };

      const openingRaw = o.debit - o.credit;
      const openingSigned = meta.normalSide === 'debit' ? openingRaw : -openingRaw;

      const periodNet = p.debit - p.credit;
      const closingSigned =
        meta.normalSide === 'debit' ? openingSigned + periodNet : openingSigned - periodNet;

      const opening = round2(openingSigned);
      const closing = round2(closingSigned);

      rows.push({
        accountId: id,
        accountCode: meta.code,
        accountName: meta.name,
        accountType: meta.type,
        normalSide: meta.normalSide as 'debit' | 'credit',
        opening,
        debit: round2(p.debit),
        credit: round2(p.credit),
        net: round2(periodNet),
        closing,
      });

      totalOpening += openingSigned;
      totalDebit += p.debit;
      totalCredit += p.credit;
      totalClosing += closingSigned;
    }

    rows.sort((a, b) => a.accountCode.localeCompare(b.accountCode));

    const difference = round2(totalDebit - totalCredit);
    return {
      organizationId: context.organizationId,
      from: from ? from.toISOString() : null,
      to: to ? to.toISOString() : null,
      businessLine,
      generatedAt: new Date().toISOString(),
      rows,
      totals: {
        opening: round2(totalOpening),
        debit: round2(totalDebit),
        credit: round2(totalCredit),
        closing: round2(totalClosing),
        difference,
      },
      balanced: Math.abs(difference) < 0.005,
    };
  }

  private async aggregateLines(
  context: OrganizationContext,
  entryIds: any[],
  businessLine?: string,
  session?: ClientSession,
): Promise<any[]> {
  if (entryIds.length === 0) return [];

  const match: Record<string, unknown> = {
    organizationId: context.organizationId,
    journalEntryId: { $in: entryIds },
  };

  if (businessLine) match.businessLine = businessLine;

  const aggregation = this.lines.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$accountId',
        accountCode: { $first: '$accountCode' },
        debit: { $sum: '$debit' },
        credit: { $sum: '$credit' },
      },
    },
  ]);

  if (session) {
    aggregation.session(session);
  }

  return aggregation;
}
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
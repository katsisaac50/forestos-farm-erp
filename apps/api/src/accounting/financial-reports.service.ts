import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ChartOfAccount, JournalEntry, JournalLine } from './accounting.schema';
import { OrganizationContext, requireOrganizationContext } from '../organizations/organization-context';
import { organizationFilter } from '../organizations/organization-scope';
import { TrialBalanceService } from './trial-balance.service';

export type ReportLine = {
  accountCode: string;
  accountName: string;
  accountType: string;
  amount: number;
};

export type ProfitAndLoss = {
  organizationId: string;
  from: string;
  to: string;
  businessLine?: string;
  generatedAt: string;
  revenue: ReportLine[];
  revenueTotal: number;
  cogs: ReportLine[];
  cogsTotal: number;
  grossProfit: number;
  expenses: ReportLine[];
  expensesTotal: number;
  netIncome: number;
  balanced: boolean;
};

export type BalanceSheet = {
  organizationId: string;
  asOf: string;
  businessLine?: string;
  generatedAt: string;
  assets: ReportLine[];
  assetsTotal: number;
  liabilities: ReportLine[];
  liabilitiesTotal: number;
  equity: ReportLine[];
  equityTotal: number;
  retainedEarnings: number;
  balanced: boolean;
  difference: number;
};

export type CashFlow = {
  organizationId: string;
  from: string;
  to: string;
  generatedAt: string;
  openingCash: number;
  closingCash: number;
  netChange: number;
  inflows: Array<{ date: string; description: string; amount: number; journalNumber: string }>;
  outflows: Array<{ date: string; description: string; amount: number; journalNumber: string }>;
};

@Injectable()
export class FinancialReportsService {
  constructor(
    @InjectModel(JournalEntry.name) private entries: Model<JournalEntry>,
    @InjectModel(JournalLine.name) private lines: Model<JournalLine>,
    @InjectModel(ChartOfAccount.name) private accounts: Model<ChartOfAccount>,
    private readonly trialBalance: TrialBalanceService,
  ) {}

  async profitAndLoss(
    rawContext: OrganizationContext,
    from: Date,
    to: Date,
    businessLine?: string,
  ): Promise<ProfitAndLoss> {
    const context = requireOrganizationContext(rawContext);
    const tb = await this.trialBalance.generate(context, from, to, businessLine);

    const revenue: ReportLine[] = [];
    const cogs: ReportLine[] = [];
    const expenses: ReportLine[] = [];

    for (const row of tb.rows) {
      // For P&L we care about *movement* in the period, not opening/closing.
      // Movement in normal-side terms:
      //   revenue/equity: credit - debit     => -net
      //   expense/cogs/asset: debit - credit =>  net
      if (row.accountType === 'revenue') {
        const amount = -row.net;
        if (amount !== 0)
          revenue.push({ accountCode: row.accountCode, accountName: row.accountName, accountType: row.accountType, amount });
      } else if (row.accountType === 'cogs') {
        const amount = row.net;
        if (amount !== 0)
          cogs.push({ accountCode: row.accountCode, accountName: row.accountName, accountType: row.accountType, amount });
      } else if (row.accountType === 'expense') {
        const amount = row.net;
        if (amount !== 0)
          expenses.push({ accountCode: row.accountCode, accountName: row.accountName, accountType: row.accountType, amount });
      }
    }

    sortByCode(revenue);
    sortByCode(cogs);
    sortByCode(expenses);

    const revenueTotal = round2(revenue.reduce((s, r) => s + r.amount, 0));
    const cogsTotal = round2(cogs.reduce((s, r) => s + r.amount, 0));
    const expensesTotal = round2(expenses.reduce((s, r) => s + r.amount, 0));
    const grossProfit = round2(revenueTotal - cogsTotal);
    const netIncome = round2(grossProfit - expensesTotal);

    return {
      organizationId: context.organizationId,
      from: from.toISOString(),
      to: to.toISOString(),
      businessLine,
      generatedAt: new Date().toISOString(),
      revenue,
      revenueTotal,
      cogs,
      cogsTotal,
      grossProfit,
      expenses,
      expensesTotal,
      netIncome,
      balanced: tb.balanced,
    };
  }

  async balanceSheet(
    rawContext: OrganizationContext,
    asOf: Date,
    businessLine?: string,
  ): Promise<BalanceSheet> {
    const context = requireOrganizationContext(rawContext);
    // Cumulative up to asOf: from = undefined means "from inception".
    const tb = await this.trialBalance.generate(context, undefined, asOf, businessLine);

    const assets: ReportLine[] = [];
    const liabilities: ReportLine[] = [];
    const equity: ReportLine[] = [];

    let revenueTotal = 0;
    let cogsTotal = 0;
    let expensesTotal = 0;

    for (const row of tb.rows) {
      // For BS we care about cumulative closing (signed on normal side).
      if (row.accountType === 'asset') {
        if (row.closing !== 0)
          assets.push({ accountCode: row.accountCode, accountName: row.accountName, accountType: row.accountType, amount: row.closing });
      } else if (row.accountType === 'liability') {
        if (row.closing !== 0)
          liabilities.push({ accountCode: row.accountCode, accountName: row.accountName, accountType: row.accountType, amount: row.closing });
      } else if (row.accountType === 'equity') {
        if (row.closing !== 0)
          equity.push({ accountCode: row.accountCode, accountName: row.accountName, accountType: row.accountType, amount: row.closing });
      } else if (row.accountType === 'revenue') {
        revenueTotal += row.closing;
      } else if (row.accountType === 'cogs') {
        cogsTotal += row.closing;
      } else if (row.accountType === 'expense') {
        expensesTotal += row.closing;
      }
    }

    sortByCode(assets);
    sortByCode(liabilities);
    sortByCode(equity);

    const retainedEarnings = round2(revenueTotal - cogsTotal - expensesTotal);
    const assetsTotal = round2(assets.reduce((s, r) => s + r.amount, 0));
    const liabilitiesTotal = round2(liabilities.reduce((s, r) => s + r.amount, 0));
    const equityTotal = round2(equity.reduce((s, r) => s + r.amount, 0) + retainedEarnings);
    const difference = round2(assetsTotal - (liabilitiesTotal + equityTotal));

    return {
      organizationId: context.organizationId,
      asOf: asOf.toISOString(),
      businessLine,
      generatedAt: new Date().toISOString(),
      assets,
      assetsTotal,
      liabilities,
      liabilitiesTotal,
      equity,
      equityTotal,
      retainedEarnings,
      balanced: Math.abs(difference) < 0.005,
      difference,
    };
  }

  async cashFlow(
    rawContext: OrganizationContext,
    from: Date,
    to: Date,
  ): Promise<CashFlow> {
    const context = requireOrganizationContext(rawContext);

    // Explicit isCash field — no more regex matching on code prefixes.
    const cashAccounts = await this.accounts
      .find(organizationFilter(context, { isCash: true }))
      .lean();
    const cashCodes = cashAccounts.map((a) => a.code);
    const cashCodeSet = new Set(cashCodes);

    // Opening = cumulative up to just before `from`
    const openingTb = await this.trialBalance.generate(
      context,
      undefined,
      new Date(from.getTime() - 1),
    );
    let openingCash = 0;
    for (const row of openingTb.rows) {
      if (cashCodeSet.has(row.accountCode)) openingCash += row.closing;
    }

    // Closing = cumulative up to `to`
    const closingTb = await this.trialBalance.generate(context, undefined, to);
    let closingCash = 0;
    for (const row of closingTb.rows) {
      if (cashCodeSet.has(row.accountCode)) closingCash += row.closing;
    }

    // Detail lines for cash-account movement in period
    const entriesInPeriod = await this.entries
      .find(
        organizationFilter(context, {
          posted: true,
          voided: false,
          date: { $gte: from, $lte: to },
        }),
      )
      .lean();

    const entryIds = entriesInPeriod.map((e) => e._id);
    const cashLines = await this.lines
      .find(
        organizationFilter(context, {
          journalEntryId: { $in: entryIds },
          accountCode: { $in: cashCodes },
        }),
      )
      .lean();

    const entryById = new Map(entriesInPeriod.map((e) => [String(e._id), e]));
    const inflows: CashFlow['inflows'] = [];
    const outflows: CashFlow['outflows'] = [];

    for (const line of cashLines) {
      const entry = entryById.get(String(line.journalEntryId));
      if (!entry) continue;
      const net = line.debit - line.credit;
      if (net === 0) continue;
      const item = {
        date: (entry.date as Date).toISOString().slice(0, 10),
        description: entry.description,
        amount: Math.abs(net),
        journalNumber: entry.journalNumber,
      };
      if (net > 0) inflows.push(item);
      else outflows.push(item);
    }
    inflows.sort((a, b) => a.date.localeCompare(b.date));
    outflows.sort((a, b) => a.date.localeCompare(b.date));

    return {
      organizationId: context.organizationId,
      from: from.toISOString(),
      to: to.toISOString(),
      generatedAt: new Date().toISOString(),
      openingCash: round2(openingCash),
      closingCash: round2(closingCash),
      netChange: round2(closingCash - openingCash),
      inflows,
      outflows,
    };
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function sortByCode(arr: ReportLine[]): void {
  arr.sort((a, b) => a.accountCode.localeCompare(b.accountCode));
}
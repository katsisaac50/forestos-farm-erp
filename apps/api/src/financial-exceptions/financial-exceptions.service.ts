import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  OrganizationContext,
  requireOrganizationContext,
} from '../organizations/organization-context';
import { organizationFilter } from '../organizations/organization-scope';
import { FinanceTransaction } from '../finance/finance.schema';
import { FinancialReconciliation } from '../financial-reconciliation/financial-reconciliation.schema';
import { StatementImport, StatementRow } from '../statement-matching/statement-matching.schema';

@Injectable()
export class FinancialExceptionsService {
  constructor(
    @InjectModel(FinanceTransaction.name) private tx: Model<FinanceTransaction>,
    @InjectModel(FinancialReconciliation.name) private rec: Model<FinancialReconciliation>,
    @InjectModel(StatementImport.name) private imports: Model<StatementImport>,
    @InjectModel(StatementRow.name) private rows: Model<StatementRow>,
  ) {}

  async report(month: string | undefined, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const m = month || new Date().toISOString().slice(0, 7);

    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) {
      throw new BadRequestException('month must use YYYY-MM format');
    }

    const [y, mm] = m.split('-').map(Number);
    const start = new Date(Date.UTC(y, mm - 1, 1));
    const end = new Date(Date.UTC(y, mm, 1));

    const [txs, recs, imports] = await Promise.all([
      this.tx
        .find(
          organizationFilter(context, {
            date: { $gte: start, $lt: end },
          }),
        )
        .sort({ date: 1 })
        .limit(2000)
        .lean(),

      this.rec
        .find(organizationFilter(context, { month: m }))
        .limit(300)
        .lean(),

      this.imports
        .find(organizationFilter(context, { month: m }))
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
    ]);

    const ids = imports.map((item: any) => item.importId);

    const rows: any[] = ids.length
      ? await this.rows
          .find(
            organizationFilter(context, {
              importId: { $in: ids },
            }),
          )
          .limit(5000)
          .lean()
      : [];

    const missing = txs.filter(
      (transaction: any) =>
        !String(transaction.receiptReference || '').trim(),
    );

    const groups = new Map<string, any[]>();

    for (const transaction of txs as any[]) {
      const key =
        `${transaction.direction}|${Number(transaction.amountUgx)}|` +
        `${new Date(transaction.date).toISOString().slice(0, 10)}|` +
        `${String(transaction.description || '').trim().toLowerCase()}`;

      if (!groups.has(key)) {
        groups.set(key, []);
      }

      groups.get(key)!.push(transaction);
    }

    const duplicates = [...groups.entries()]
      .filter(
        ([key, values]) =>
          values.length > 1 && Number(key.split('|')[1]) > 0,
      )
      .map(([fingerprint, values]) => ({
        fingerprint,
        count: values.length,
        reason:
          'Same date, amount, direction and description; review manually.',
        transactions: values.map((transaction: any) => ({
          id: String(transaction._id),
          transactionId: transaction.transactionId,
          date: transaction.date,
          direction: transaction.direction,
          amountUgx: transaction.amountUgx,
          description: transaction.description,
          receiptReference: transaction.receiptReference || '',
        })),
      }));

    const recExceptions = recs.filter(
      (reconciliation: any) =>
        Math.abs(Number(reconciliation.closingDifferenceUgx) || 0) > 1 ||
        reconciliation.status === 'Needs review' ||
        !reconciliation.reviewed,
    );

    const importSummary = imports.map((item: any) => {
      const importRows = rows.filter(
        (row: any) => row.importId === item.importId,
      );

      return {
        importId: item.importId,
        accountName: item.accountName,
        accountType: item.accountType,
        fileName: item.fileName,
        rowCount: item.rowCount,
        matched: importRows.filter(
          (row: any) => row.matchStatus === 'Matched',
        ).length,
        suggested: importRows.filter(
          (row: any) => row.matchStatus === 'Suggested',
        ).length,
        unmatched: importRows.filter(
          (row: any) => row.matchStatus === 'Unmatched',
        ).length,
        ignored: importRows.filter(
          (row: any) => row.matchStatus === 'Ignored',
        ).length,
      };
    });

    const unresolved = rows.filter(
      (row: any) =>
        row.matchStatus === 'Unmatched' ||
        row.matchStatus === 'Suggested',
    );

    return {
      month: m,
      generatedAt: new Date().toISOString(),

      dataLimits: {
        transactionsCapped: txs.length === 2000,
        importsCapped: imports.length === 100,
        statementRowsCapped: rows.length === 5000,
      },

      summary: {
        ledgerTransactions: txs.length,
        missingReceiptCount: missing.length,
        duplicateCandidateGroups: duplicates.length,
        statementImports: imports.length,
        statementUnmatchedCount: unresolved.filter(
          (row: any) => row.matchStatus === 'Unmatched',
        ).length,
        statementSuggestedCount: unresolved.filter(
          (row: any) => row.matchStatus === 'Suggested',
        ).length,
        reconciliationCount: recs.length,
        reconciliationNeedsAttention: recExceptions.length,
        reconciliationUnreviewedCount: recs.filter(
          (reconciliation: any) => !reconciliation.reviewed,
        ).length,
      },

      missingReceipts: missing.map((transaction: any) => ({
        id: String(transaction._id),
        transactionId: transaction.transactionId,
        date: transaction.date,
        direction: transaction.direction,
        amountUgx: transaction.amountUgx,
        category: transaction.category,
        description: transaction.description,
      })),

      duplicateCandidates: duplicates,
      statementImports: importSummary,

      unmatchedStatementRows: unresolved.map((row: any) => ({
        id: String(row._id),
        importId: row.importId,
        rowNumber: row.rowNumber,
        date: row.date,
        amountUgx: row.amountUgx,
        direction: row.direction,
        description: row.description,
        reference: row.reference || '',
        matchStatus: row.matchStatus,
        matchReason: row.matchReason || '',
      })),

      reconciliationExceptions: recExceptions.map(
        (reconciliation: any) => ({
          id: String(reconciliation._id),
          accountName: reconciliation.accountName,
          accountType: reconciliation.accountType,
          month: reconciliation.month,
          closingDifferenceUgx: reconciliation.closingDifferenceUgx,
          status: reconciliation.status,
          reviewed: reconciliation.reviewed,
          notes: reconciliation.notes || '',
        }),
      ),

      notes: [
        'Indicators are for human review, not findings of fraud.',
        'Missing receipt reference does not prove a receipt is absent elsewhere.',
        'Legitimate recurring transactions may appear as duplicate candidates.',
        'Data caps may make exception lists incomplete.',
        'This is a management report, not audited accounting or bank reconciliation.',
      ],
    };
  }
}
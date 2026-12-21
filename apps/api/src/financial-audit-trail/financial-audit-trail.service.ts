
import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { Model } from 'mongoose';
import {
  OrganizationContext,
} from '../organizations/organization-context';
import { organizationFilter } from '../organizations/organization-scope';
import { FinancialAuditEntry } from './financial-audit-trail.schema';
import { FinancialEvidence } from '../financial-evidence/financial-evidence.schema';
import { FinancialAction } from '../financial-action-centre/financial-action.schema';
import { FinancialInvestigation } from '../financial-investigations/financial-investigation.schema';
import { FinancialReconciliation } from '../financial-reconciliation/financial-reconciliation.schema';
import { FinanceTransaction } from '../finance/finance.schema';

@Injectable()
export class FinancialAuditTrailService {
  constructor(
    @InjectModel(FinancialAuditEntry.name)
    private readonly entries: Model<FinancialAuditEntry>,
    @InjectModel(FinancialEvidence.name)
    private readonly evidence: Model<FinancialEvidence>,
    @InjectModel(FinancialAction.name)
    private readonly actions: Model<FinancialAction>,
    @InjectModel(FinancialInvestigation.name)
    private readonly investigations: Model<FinancialInvestigation>,
    @InjectModel(FinancialReconciliation.name)
    private readonly reconciliations: Model<FinancialReconciliation>,
    @InjectModel(FinanceTransaction.name)
    private readonly transactions: Model<FinanceTransaction>,
  ) {}

  async list(
    context: OrganizationContext,
    requestedMonth?: string,
    entityType?: string,
    entityReference?: string,
  ) {
    const month =
      requestedMonth || new Date().toISOString().slice(0, 7);

    this.validateMonth(month);

    await this.syncSnapshotEvents(context, month);

    const filters: Record<string, unknown> = { month };

    if (entityType) {
      filters.entityType = entityType;
    }

    if (entityReference) {
      filters.entityReference = entityReference;
    }

    return this.entries
      .find(organizationFilter(context, filters))
      .sort({ occurredAt: -1, createdAt: -1 })
      .limit(2000)
      .lean();
  }

  private async syncSnapshotEvents(
    context: OrganizationContext,
    month: string,
  ): Promise<void> {
    const start = new Date(`${month}-01T00:00:00.000Z`);
    const end = new Date(
      Date.UTC(
        Number(month.slice(0, 4)),
        Number(month.slice(5, 7)),
        1,
      ),
    );

    const [
      transactions,
      investigations,
      actions,
      evidence,
      reconciliations,
    ] = await Promise.all([
      this.transactions
        .find(
          organizationFilter(context, {
            date: { $gte: start, $lt: end },
          }),
        )
        .limit(2000)
        .lean(),

      this.investigations
        .find(organizationFilter(context, { month }))
        .limit(1000)
        .lean(),

      this.actions
        .find(organizationFilter(context, { month }))
        .limit(1000)
        .lean(),

      this.evidence
        .find(organizationFilter(context, { month }))
        .limit(1000)
        .lean(),

      this.reconciliations
        .find(organizationFilter(context, { month }))
        .limit(500)
        .lean(),
    ]);

    const docs: Array<{
      sourceType: string;
      sourceId: string;
      eventKey: string;
      entityType: string;
      entityReference: string;
      eventType: string;
      summary: string;
      sourceStatus?: string;
      evidenceStatus?: string;
      actionStatus?: string;
      reviewer?: string;
      occurredAt?: Date;
      details?: Record<string, unknown>;
    }> = [];

    for (const x of transactions as any[]) {
      docs.push({
        sourceType: 'Transaction',
        sourceId: String(x._id),
        eventKey: 'snapshot',
        entityType: 'Transaction',
        entityReference: String(x.transactionId),
        eventType: 'Transaction snapshot',
        summary:
          `${x.direction} ${x.amountUgx} UGX - ` +
          `${x.description || x.category || 'No description'}`,
        occurredAt: x.date,
        details: {
          amountUgx: x.amountUgx,
          direction: x.direction,
          category: x.category,
          receiptReference: x.receiptReference,
        },
      });
    }

    for (const x of investigations as any[]) {
      docs.push({
        sourceType: 'Investigation',
        sourceId: String(x._id),
        eventKey: 'snapshot',
        entityType: 'Investigation',
        entityReference: String(x.investigationId),
        eventType: 'Investigation snapshot',
        summary: x.title || 'Financial investigation',
        sourceStatus: x.status,
        occurredAt: x.updatedAt || x.createdAt,
        details: {
          priority: x.priority,
          assignedTo: x.assignedTo,
          dueDate: x.dueDate,
          resolutionNote: x.resolutionNote,
        },
      });

      for (const [index, history] of (x.history || []).entries()) {
        docs.push({
          sourceType: 'Investigation',
          sourceId: String(x._id),
          eventKey: `history:${index}`,
          entityType: 'Investigation',
          entityReference: String(x.investigationId),
          eventType: String(history.event || 'Investigation history'),
          summary: String(
            history.note || history.event || 'Investigation update',
          ),
          occurredAt: history.at
            ? new Date(history.at)
            : x.updatedAt || x.createdAt,
          details: { history },
        });
      }
    }

    for (const x of actions as any[]) {
      docs.push({
        sourceType: 'Action',
        sourceId: String(x._id),
        eventKey: 'snapshot',
        entityType: 'Corrective action',
        entityReference: String(x.actionId),
        eventType: 'Action snapshot',
        summary: x.title || 'Corrective action',
        sourceStatus: x.status,
        actionStatus: x.status,
        occurredAt: x.updatedAt || x.createdAt,
        details: {
          priority: x.priority,
          assignedTo: x.assignedTo,
          dueDate: x.dueDate,
          actionNote: x.actionNote,
          verificationNote: x.verificationNote,
        },
      });

      for (const [index, history] of (x.history || []).entries()) {
        docs.push({
          sourceType: 'Action',
          sourceId: String(x._id),
          eventKey: `history:${index}`,
          entityType: 'Corrective action',
          entityReference: String(x.actionId),
          eventType: String(history.event || 'Action history'),
          summary: String(
            history.note || history.event || 'Action update',
          ),
          actionStatus: String(history.to || x.status),
          occurredAt: history.at
            ? new Date(history.at)
            : x.updatedAt || x.createdAt,
          details: { history },
        });
      }
    }

    for (const x of evidence as any[]) {
      docs.push({
        sourceType: 'Evidence',
        sourceId: String(x._id),
        eventKey: 'snapshot',
        entityType: 'Evidence',
        entityReference: String(x.evidenceId),
        eventType: 'Evidence snapshot',
        summary: x.title || 'Evidence reference',
        evidenceStatus: x.reviewStatus,
        reviewer: x.reviewedBy,
        occurredAt: x.updatedAt || x.createdAt,
        details: {
          evidenceType: x.evidenceType,
          reference: x.reference,
          sourceActionId: x.sourceActionId,
          reviewNote: x.reviewNote,
        },
      });

      for (const [index, history] of (x.history || []).entries()) {
        docs.push({
          sourceType: 'Evidence',
          sourceId: String(x._id),
          eventKey: `history:${index}`,
          entityType: 'Evidence',
          entityReference: String(x.evidenceId),
          eventType: String(history.event || 'Evidence history'),
          summary: String(
            history.note || history.event || 'Evidence update',
          ),
          evidenceStatus: String(
            history.to || x.reviewStatus,
          ),
          reviewer: x.reviewedBy,
          occurredAt: history.at
            ? new Date(history.at)
            : x.updatedAt || x.createdAt,
          details: { history },
        });
      }
    }

    for (const x of reconciliations as any[]) {
      docs.push({
        sourceType: 'Reconciliation',
        sourceId: String(x._id),
        eventKey: 'snapshot',
        entityType: 'Reconciliation',
        entityReference: `${x.accountName}-${month}`,
        eventType: 'Reconciliation snapshot',
        summary:
          `${x.accountName}: ${x.status}; difference ` +
          `${x.closingDifferenceUgx ?? 'not recorded'} UGX`,
        sourceStatus: x.status,
        reviewer: x.reviewedBy,
        occurredAt: x.updatedAt || x.createdAt,
        details: {
          accountType: x.accountType,
          closingDifferenceUgx: x.closingDifferenceUgx,
          reviewed: x.reviewed,
          reviewedAt: x.reviewedAt,
        },
      });
    }

    for (const item of docs) {
      const occurredAt =
        item.occurredAt &&
        !Number.isNaN(new Date(item.occurredAt).getTime())
          ? new Date(item.occurredAt)
          : new Date(0);

      const identity = [
        context.organizationId,
        month,
        item.sourceType,
        item.sourceId,
        item.eventKey,
      ].join('|');

      const auditEntryId =
        `AUD-${createHash('sha256')
          .update(identity)
          .digest('hex')
          .toUpperCase()}`;

      const insertFields = {
  organizationId: context.organizationId,
  createdBy: context.userId,
  auditEntryId,
};

const contentFields = {
  month,
  entityType: item.entityType,
  entityReference: item.entityReference,
  eventType: item.eventType,
  summary: item.summary,
  sourceStatus: item.sourceStatus,
  evidenceStatus: item.evidenceStatus,
  actionStatus: item.actionStatus,
  reviewer: item.reviewer,
  occurredAt,
  details: item.details,
};

const update =
  item.eventKey === 'snapshot'
    ? {
        $set: contentFields,
        $setOnInsert: insertFields,
      }
    : {
        $setOnInsert: {
          ...insertFields,
          ...contentFields,
        },
      };

await this.entries.updateOne(
  organizationFilter(context, { auditEntryId }),
  update,
  { upsert: true },
);
    }
  }

  private validateMonth(month: string): void {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new BadRequestException(
        'month must use YYYY-MM format',
      );
    }
  }
}

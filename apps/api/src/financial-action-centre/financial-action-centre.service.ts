
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { Model } from 'mongoose';
import {
  OrganizationContext,
} from '../organizations/organization-context';
import {
  organizationDocument,
  organizationFilter,
} from '../organizations/organization-scope';
import { FinancialInvestigation } from '../financial-investigations/financial-investigation.schema';
import { FinancialReconciliation } from '../financial-reconciliation/financial-reconciliation.schema';
import { UpdateActionDto } from './update-action.dto';
import { FinancialAction } from './financial-action.schema';

@Injectable()
export class FinancialActionCentreService {
  constructor(
    @InjectModel(FinancialAction.name)
    private readonly actions: Model<FinancialAction>,
    @InjectModel(FinancialInvestigation.name)
    private readonly investigations: Model<FinancialInvestigation>,
    @InjectModel(FinancialReconciliation.name)
    private readonly reconciliations: Model<FinancialReconciliation>,
  ) {}

  async list(
    context: OrganizationContext,
    requestedMonth?: string,
    status?: string,
  ) {
    const month = requestedMonth || new Date().toISOString().slice(0, 7);
    this.validateMonth(month);

    const allowed = [
      'Open',
      'In progress',
      'Awaiting verification',
      'Completed',
    ];

    if (status && !allowed.includes(status)) {
      throw new BadRequestException('Invalid action status');
    }

    await this.seedActions(context, month);

    const filters: Record<string, unknown> = { month };
    if (status) filters.status = status;

    return this.actions
      .find(organizationFilter(context, filters))
      .sort({ priority: -1, dueDate: 1, createdAt: -1 })
      .limit(500)
      .lean();
  }

  private async seedActions(
    context: OrganizationContext,
    month: string,
  ): Promise<void> {
    const [investigations, reconciliations] = await Promise.all([
      this.investigations
        .find(
          organizationFilter(context, {
            month,
            status: { $nin: ['Resolved', 'Closed - reviewed'] },
          }),
        )
        .limit(1000)
        .lean(),

      this.reconciliations
        .find(organizationFilter(context, { month }))
        .limit(500)
        .lean(),
    ]);

    for (const item of investigations as any[]) {
      const originalReference = String(item.investigationId);
      const sourceReference =
        `${context.organizationId}:Investigation:${originalReference}`;

      const actionId = this.buildActionId(
        context.organizationId,
        'Investigation',
        originalReference,
      );

      const payload = organizationDocument(context, {
        actionId,
        sourceType: 'Investigation',
        sourceReference,
        month,
        title: `Resolve investigation: ${item.title}`,
        description:
          item.description ||
          'Review and resolve this financial investigation.',
        priority: [
          'Low',
          'Medium',
          'High',
          'Critical',
        ].includes(item.priority)
          ? item.priority
          : 'Medium',
        status: 'Open',
        assignedTo: item.assignedTo || '',
        dueDate: item.dueDate || undefined,
        history: [
          {
            at: new Date(),
            event: 'Created from outstanding investigation',
          },
        ],
      });

      await this.actions.updateOne(
        organizationFilter(context, {
          sourceType: 'Investigation',
          sourceReference,
        }),
        { $setOnInsert: payload },
        { upsert: true },
      );
    }

    for (const item of reconciliations as any[]) {
      if (item.status === 'Matched' && item.reviewed) {
        continue;
      }

      const originalReference = `${item.accountName}-${month}`;
      const sourceReference =
        `${context.organizationId}:Reconciliation:${originalReference}`;

      const actionId = this.buildActionId(
        context.organizationId,
        'Reconciliation',
        originalReference,
      );

      const payload = organizationDocument(context, {
        actionId,
        sourceType: 'Reconciliation',
        sourceReference,
        month,
        title: `Review reconciliation: ${item.accountName}`,
        description:
          `Reconciliation status: ${item.status}; closing difference: ` +
          `${item.closingDifferenceUgx ?? 'not recorded'} UGX.`,
        priority:
          Math.abs(Number(item.closingDifferenceUgx) || 0) > 1
            ? 'High'
            : 'Medium',
        status: 'Open',
        assignedTo: '',
        history: [
          {
            at: new Date(),
            event: 'Created from reconciliation needing attention',
          },
        ],
      });

      await this.actions.updateOne(
        organizationFilter(context, {
          sourceType: 'Reconciliation',
          sourceReference,
        }),
        { $setOnInsert: payload },
        { upsert: true },
      );
    }
  }

  async update(
    context: OrganizationContext,
    actionId: string,
    dto: UpdateActionDto,
    actor: string,
  ) {
    const action = await this.actions.findOne(
      organizationFilter(context, { actionId }),
    );

    if (!action) {
      throw new NotFoundException(
        'Financial action not found. Refresh the action centre to generate actions from current source records.',
      );
    }

    const previousStatus = action.status;

    if (
      dto.status === 'Completed' &&
      !String(
        dto.verificationNote || action.verificationNote || '',
      ).trim()
    ) {
      throw new BadRequestException(
        'A verification note is required before completing an action.',
      );
    }

    if (dto.status === 'Completed' && dto.verificationNote) {
      action.verificationNote = dto.verificationNote.trim();
    }

    if (dto.status && dto.status !== previousStatus) {
      action.history.push({
        at: new Date(),
        event: 'Status changed',
        from: previousStatus,
        to: dto.status,
        actor,
      });

      action.status = dto.status;

      if (dto.status === 'Completed') {
        action.completedAt = new Date();
        action.completedBy = actor;
      } else {
        action.completedAt = undefined;
        action.completedBy = undefined;
      }
    }

    if (dto.actionNote !== undefined) {
      action.actionNote = dto.actionNote.trim();
    }

    if (dto.assignedTo !== undefined) {
      action.assignedTo = dto.assignedTo.trim();
    }

    if (
      dto.verificationNote !== undefined &&
      dto.status !== 'Completed'
    ) {
      action.verificationNote = dto.verificationNote.trim();
    }

    action.history.push({
      at: new Date(),
      event: 'Action updated',
      actor,
    });

    await action.save();
    return action;
  }

  private buildActionId(
    organizationId: string,
    sourceType: string,
    sourceReference: string,
  ): string {
    const identity =
      `${organizationId}|${sourceType}|${sourceReference}`;

    const hash = createHash('sha256')
      .update(identity)
      .digest('hex')
      .slice(0, 32)
      .toUpperCase();

    return `ACT-${hash}`;
  }

  private validateMonth(month: string): void {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new BadRequestException(
        'month must use YYYY-MM format',
      );
    }
  }
}

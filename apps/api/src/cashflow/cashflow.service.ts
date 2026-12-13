import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { UnitOfWork } from '../common/unit-of-work';
import {
  OrganizationContext,
  requireOrganizationContext,
} from '../organizations/organization-context';
import { organizationFilter } from '../organizations/organization-scope';
import { CashPosition, CashflowPlan, CapitalDecision } from './cashflow.schema';

@Injectable()
export class CashflowService {
  constructor(
    @InjectModel(CashPosition.name) private readonly positions: Model<CashPosition>,
    @InjectModel(CashflowPlan.name) private readonly plans: Model<CashflowPlan>,
    @InjectModel(CapitalDecision.name) private readonly decisions: Model<CapitalDecision>,
    private readonly audit: AuditService,
    private readonly uow: UnitOfWork,
  ) {}

  private actorEmail(user: any): string {
    const email = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
    if (!email) throw new BadRequestException('Authenticated user email is missing');
    return email;
  }

  private safeDto(dto: any, allowedFields: readonly string[]): Record<string, any> {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException('A valid request body is required');
    }

    const safe: Record<string, any> = {};
    for (const field of allowedFields) {
      if (Object.prototype.hasOwnProperty.call(dto, field)) {
        safe[field] = dto[field];
      }
    }
    return safe;
  }

  async dashboard(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);

    const [positions, plans, decisions] = await Promise.all([
      this.positions.find(organizationFilter(context))
        .sort({ asOfDate: -1, createdAt: -1 }).limit(1).lean(),
      this.plans.find(organizationFilter(context))
        .sort({ periodStart: 1 }).lean(),
      this.decisions.find(organizationFilter(context))
        .sort({ decisionDate: -1 }).lean(),
    ]);

    const latest = positions[0] as any;
    const planRows = plans as any[];
    const decisionRows = decisions as any[];

    const plannedInflowsUgx = planRows
      .filter(p => p.category === 'inflow' && !['cancelled', 'completed'].includes(p.status))
      .reduce((s, p) => s + Number(p.plannedAmountUgx || 0), 0);
    const plannedOutflowsUgx = planRows
      .filter(p => p.category === 'outflow' && !['cancelled', 'completed'].includes(p.status))
      .reduce((s, p) => s + Number(p.plannedAmountUgx || 0), 0);
    const plannedReservesUgx = planRows
      .filter(p => p.category === 'reserve' && !['cancelled', 'completed'].includes(p.status))
      .reduce((s, p) => s + Number(p.plannedAmountUgx || 0), 0);
    const plannedInvestmentsUgx = planRows
      .filter(p => p.category === 'investment' && !['cancelled', 'completed'].includes(p.status))
      .reduce((s, p) => s + Number(p.plannedAmountUgx || 0), 0);

    const netPlannedMovementUgx =
      plannedInflowsUgx - plannedOutflowsUgx - plannedReservesUgx - plannedInvestmentsUgx;
    const draftDecisions = decisionRows.filter(d => ['draft', 'approved'].includes(d.status));

    return {
      latestCashPosition: latest || null,
      plans,
      decisions,
      totals: {
        plannedInflowsUgx,
        plannedOutflowsUgx,
        plannedReservesUgx,
        plannedInvestmentsUgx,
        netPlannedMovementUgx,
      },
      capitalDecisionSummary: {
        draftOrApprovedCount: draftDecisions.length,
        proposedAmountUgx: draftDecisions.reduce(
          (s, d) => s + Number(d.proposedAmountUgx || 0), 0,
        ),
      },
      warning: latest
        ? 'The cash position is a manually entered snapshot, not a live bank balance. Reconcile all accounts and pending transactions before relying on it.'
        : 'No opening cash position recorded. Forecasts are planning scenarios only and must not be treated as available cash.',
    };
  }

  async listPositions(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    return this.positions.find(organizationFilter(context))
      .sort({ asOfDate: -1, createdAt: -1 }).lean();
  }

  async createPosition(dto: any, user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);
    const safe = this.safeDto(dto, [
      'asOfDate',
      'openingCashUgx',
      'note',
    ]);

    if (!safe.asOfDate || !String(safe.note || '').trim()) {
      throw new BadRequestException('As-of date and reconciliation note are required.');
    }

    const amount = Number(safe.openingCashUgx);
    if (!Number.isFinite(amount) || amount < 0) {
      throw new BadRequestException('Cash position must be a valid non-negative amount.');
    }

    return this.uow.run(async (session: ClientSession) => {
      const [row]: any[] = await this.positions.create([{
        ...safe,
        organizationId: context.organizationId,
        openingCashUgx: amount,
        recordedBy: actorEmail,
      }], { session });

      await this.audit.recordForTenant(
        { tenantId: context.organizationId, actorEmail },
        'created',
        'cash_position',
        String(row._id),
        `Recorded cash position as of ${row.asOfDate}: UGX ${amount}`,
        { organizationId: context.organizationId },
        session,
      );
      return row;
    });
  }

  async listPlans(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    return this.plans.find(organizationFilter(context))
      .sort({ periodStart: 1 }).lean();
  }

  async createPlan(dto: any, user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);
    const safe = this.safeDto(dto, [
      'planCode',
      'title',
      'periodStart',
      'periodEnd',
      'category',
      'plannedAmountUgx',
      'confidence',
      'relatedBusinessLine',
      'note',
      'status',
    ]);

    if (
      !safe.planCode?.trim() || !safe.title?.trim() ||
      !safe.periodStart || !safe.periodEnd || !safe.category
    ) {
      throw new BadRequestException('Plan code, title, dates and category are required.');
    }
    if (safe.periodEnd < safe.periodStart) {
      throw new BadRequestException('Period end must be on or after period start.');
    }

    const amount = Number(safe.plannedAmountUgx);
    if (!Number.isFinite(amount) || amount < 0) {
      throw new BadRequestException('Planned amount must be a valid non-negative UGX amount.');
    }

    const planCode = safe.planCode.trim();

    return this.uow.run(async (session: ClientSession) => {
      const existing = await this.plans.findOne(
        organizationFilter(context, { planCode }),
      ).session(session).lean();

      if (existing) throw new BadRequestException('Plan code already exists.');

      const [row]: any[] = await this.plans.create([{
        ...safe,
        organizationId: context.organizationId,
        planCode,
        plannedAmountUgx: amount,
        createdBy: actorEmail,
      }], { session });

      await this.audit.recordForTenant(
        { tenantId: context.organizationId, actorEmail },
        'created',
        'cashflow_plan',
        String(row._id),
        `Created cash flow plan ${row.planCode}`,
        { organizationId: context.organizationId },
        session,
      );
      return row;
    });
  }

  async listDecisions(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    return this.decisions.find(organizationFilter(context))
      .sort({ decisionDate: -1 }).lean();
  }

  async createDecision(dto: any, user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const actorEmail = this.actorEmail(user);
    const safe = this.safeDto(dto, [
      'decisionCode',
      'decisionDate',
      'purpose',
      'destination',
      'proposedAmountUgx',
      'protectedReserveUgx',
      'cashAvailableUgx',
      'otherCommittedUgx',
      'rationale',
      'status',
    ]);

    if (
      !safe.decisionCode?.trim() || !safe.decisionDate ||
      !safe.purpose?.trim() || !safe.destination || !safe.rationale?.trim()
    ) {
      throw new BadRequestException(
        'Decision code, date, purpose, destination and rationale are required.',
      );
    }

    const fields = [
      'proposedAmountUgx',
      'protectedReserveUgx',
      'cashAvailableUgx',
      'otherCommittedUgx',
    ];
    const amounts: Record<string, number> = {};

    for (const field of fields) {
      const value = Number(safe[field]);
      if (!Number.isFinite(value) || value < 0) {
        throw new BadRequestException(`${field} must be a valid non-negative amount.`);
      }
      amounts[field] = value;
    }

    const decisionCode = safe.decisionCode.trim();
    const investable = Math.max(
      0,
      amounts.cashAvailableUgx -
        amounts.protectedReserveUgx -
        amounts.otherCommittedUgx,
    );

    return this.uow.run(async (session: ClientSession) => {
      const existing = await this.decisions.findOne(
        organizationFilter(context, { decisionCode }),
      ).session(session).lean();

      if (existing) throw new BadRequestException('Decision code already exists.');

      const [row]: any[] = await this.decisions.create([{
        ...safe,
        ...amounts,
        organizationId: context.organizationId,
        decisionCode,
        status: safe.status || 'draft',
        recordedBy: actorEmail,
      }], { session });

      await this.audit.recordForTenant(
        { tenantId: context.organizationId, actorEmail },
        'created',
        'capital_decision',
        String(row._id),
        `Created capital allocation decision ${row.decisionCode}`,
        {
          organizationId: context.organizationId,
          investableCashAtEntryUgx: investable,
          proposedAmountUgx: amounts.proposedAmountUgx,
        },
        session,
      );

      return {
        ...row.toObject(),
        investableCashAtEntryUgx: investable,
        withinEnteredCashLimit: amounts.proposedAmountUgx <= investable,
      };
    });
  }
}
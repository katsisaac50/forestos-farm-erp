import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { OrganizationContext, requireOrganizationContext } from '../organizations/organization-context';
import { organizationFilter } from '../organizations/organization-scope';
import { InvestmentScenario, InvestmentDecision } from './investment.schema';

@Injectable()
export class InvestmentService {
  constructor(
    @InjectModel(InvestmentScenario.name) private scenarios: Model<InvestmentScenario>,
    @InjectModel(InvestmentDecision.name) private decisions: Model<InvestmentDecision>,
    private audit: AuditService,
  ) {}

  private context(rawContext: OrganizationContext): OrganizationContext {
    return requireOrganizationContext(rawContext);
  }

  private actorEmail(user: any): string {
    const email = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
    if (!email) throw new BadRequestException('Authenticated user email is required.');
    return email;
  }

  private handleDuplicateKey(error: any, message: string): never {
    if (error?.code === 11000) {
      throw new ConflictException(message);
    }
    throw error;
  }
  private auditContext(context: OrganizationContext, user: any) {
    return {
      tenantId: context.organizationId,
      actorEmail: this.actorEmail(user),
    };
  }

  private calculate(s: any) {
    const years = Math.max(1, Math.min(40, Math.floor(Number(s.horizonYears))));
    const initial = Number(s.initialInvestmentUgx || 0);
    const contingency = Number(s.contingencyPct || 0) / 100;
    const initialWithContingency = initial * (1 + contingency);
    const rg = Number(s.annualRevenueGrowthPct || 0) / 100;
    const cg = Number(s.annualCostGrowthPct || 0) / 100;
    const dr = Number(s.discountRatePct || 0) / 100;
    let cumulative = -initialWithContingency, npv = -initialWithContingency, discountedInflow = 0, discountedOutflow = initialWithContingency;
    let paybackYear: number | null = null;
    const yearly: any[] = [];
    for (let year=1; year<=years; year++) {
      const revenue = Number(s.annualRevenueUgx || 0) * Math.pow(1+rg,year-1);
      const cost = Number(s.annualOperatingCostUgx || 0) * Math.pow(1+cg,year-1);
      const residual = year===years ? Number(s.residualValueUgx || 0) : 0;
      const netCashflow = revenue + residual - cost;
      const discounted = netCashflow / Math.pow(1+dr,year);
      cumulative += netCashflow;
      npv += discounted;
      discountedInflow += (revenue + residual) / Math.pow(1+dr,year);
      discountedOutflow += cost / Math.pow(1+dr,year);
      if (paybackYear===null && cumulative>=0) paybackYear=year;
      yearly.push({year,revenueUgx:Math.round(revenue),operatingCostUgx:Math.round(cost),residualValueUgx:Math.round(residual),netCashflowUgx:Math.round(netCashflow),discountedNetCashflowUgx:Math.round(discounted),cumulativeCashflowUgx:Math.round(cumulative)});
    }
    const totalRevenue = yearly.reduce((a,r)=>a+r.revenueUgx+r.residualValueUgx,0);
    const totalCosts = initialWithContingency + yearly.reduce((a,r)=>a+r.operatingCostUgx,0);
    return {
      years, initialInvestmentUgx:Math.round(initial), contingencyUgx:Math.round(initial*contingency),
      initialInvestmentWithContingencyUgx:Math.round(initialWithContingency),
      totalRevenueIncludingResidualUgx:Math.round(totalRevenue), totalOperatingCostsUgx:Math.round(yearly.reduce((a,r)=>a+r.operatingCostUgx,0)),
      totalCostsIncludingInitialUgx:Math.round(totalCosts), cumulativeNetCashflowUgx:Math.round(cumulative),
      npvUgx:Math.round(npv), paybackYear, discountedBenefitCostRatio:discountedOutflow>0?Number((discountedInflow/discountedOutflow).toFixed(3)):null,
      yearly,
    };
  }

  async dashboard(rawContext: OrganizationContext) {
    const context = this.context(rawContext);
    const rows: any[] = await this.scenarios.find(organizationFilter(context)).sort({ createdAt: -1 }).lean();
    const decisions: any[] = await this.decisions.find(organizationFilter(context)).sort({ decisionDate: -1 }).lean();
    const scenarios = rows.map(s=>({...s, analysis:this.calculate(s)}));
    return { scenarios, decisions, summary: {
      scenarioCount: scenarios.length,
      approvedScenarioCount: scenarios.filter(s=>s.status==='approved').length,
      positiveNpvCount: scenarios.filter(s=>s.analysis.npvUgx>0).length,
      negativeNpvCount: scenarios.filter(s=>s.analysis.npvUgx<0).length,
    }, note:'All metrics are model outputs based on user-entered assumptions, not predictions or guaranteed returns.' };
  }

  async listScenarios(rawContext: OrganizationContext) {
    const context = this.context(rawContext);
    const rows: any[] = await this.scenarios.find(organizationFilter(context)).sort({ createdAt: -1 }).lean();
    return rows.map(s=>({...s,analysis:this.calculate(s)}));
  }

  async createScenario(dto: any, user: any, rawContext: OrganizationContext) {
    const context = this.context(rawContext);
    const actorEmail = this.actorEmail(user);

    if (!dto.scenarioCode?.trim() || !dto.name?.trim() || !dto.businessLine || !dto.startDate) {
      throw new BadRequestException('Scenario code, name, business line and start date are required.');
    }

    const numberFields=['horizonYears','initialInvestmentUgx','annualOperatingCostUgx','annualRevenueUgx','annualRevenueGrowthPct','annualCostGrowthPct','discountRatePct','contingencyPct'];
    const numeric: any={};
    for (const f of numberFields) {
      const n=Number(dto[f]);
      if (!Number.isFinite(n) || n<0) throw new BadRequestException(`${f} must be a valid non-negative number.`);
      numeric[f]=n;
    }
    if (!Number.isInteger(numeric.horizonYears) || numeric.horizonYears<1 || numeric.horizonYears>40) {
      throw new BadRequestException('Horizon must be a whole number between 1 and 40 years.');
    }
    for (const f of ['annualRevenueGrowthPct','annualCostGrowthPct','discountRatePct','contingencyPct']) {
      if (numeric[f]>100) throw new BadRequestException(`${f} cannot exceed 100%.`);
    }
    if (dto.residualValueUgx!==undefined && dto.residualValueUgx!=='' &&
      (!Number.isFinite(Number(dto.residualValueUgx)) || Number(dto.residualValueUgx)<0)) {
      throw new BadRequestException('Residual value must be non-negative.');
    }

    const scenarioCode = dto.scenarioCode.trim();
    if (await this.scenarios.findOne(organizationFilter(context, { scenarioCode })).lean()) {
      throw new BadRequestException('Scenario code already exists in this organization.');
    }

    let row: any;
    try {
      row = await this.scenarios.create({
        scenarioCode,
        name: dto.name.trim(),
        businessLine: dto.businessLine,
        startDate: dto.startDate,
        ...numeric,
        residualValueUgx: dto.residualValueUgx==='' || dto.residualValueUgx==null ? undefined : Number(dto.residualValueUgx),
        assumptions: typeof dto.assumptions === 'string' ? dto.assumptions : undefined,
        status: 'draft',
        organizationId: context.organizationId,
        createdBy: actorEmail,
      });
    } catch (error) {
      this.handleDuplicateKey(error, 'Scenario code is already in use.');
    }

    await this.audit.recordForTenant(
      this.auditContext(context, user),
      'created',
      'investment_scenario',
      String(row._id),
      `Created investment scenario ${row.scenarioCode}`,
      { businessLine: row.businessLine },
    );

    return {...row.toObject(),analysis:this.calculate(row)};
  }

  async updateStatus(id: string, dto: any, user: any, rawContext: OrganizationContext) {
    const context = this.context(rawContext);
    this.actorEmail(user);

    if (!['draft','reviewed','approved','rejected'].includes(dto.status)) {
      throw new BadRequestException('Status must be draft, reviewed, approved or rejected.');
    }

    const row: any = await this.scenarios.findOne(
      organizationFilter(context, { _id: id }),
    );

    if (!row) throw new NotFoundException('Investment scenario not found.');

    row.status = dto.status;
    await row.save();

    await this.audit.recordForTenant(
      this.auditContext(context, user),
      'updated',
      'investment_scenario',
      String(row._id),
      `Changed scenario ${row.scenarioCode} status to ${row.status}`,
    );

    return {...row.toObject(),analysis:this.calculate(row)};
  }

  async createDecision(dto: any, user: any, rawContext: OrganizationContext) {
    const context = this.context(rawContext);
    const actorEmail = this.actorEmail(user);

    if (!dto.decisionCode?.trim() || !dto.scenarioId || !dto.decisionDate || !dto.decision || !dto.rationale?.trim()) {
      throw new BadRequestException('Decision code, scenario, date, decision and rationale are required.');
    }

    const scenario = await this.scenarios.findOne(
      organizationFilter(context, { _id: dto.scenarioId }),
    ).lean();

    if (!scenario) throw new BadRequestException('Scenario not found in this organization.');

    const decisionCode = dto.decisionCode.trim();
    if (await this.decisions.findOne(organizationFilter(context, { decisionCode })).lean()) {
      throw new BadRequestException('Decision code already exists in this organization.');
    }

    let row: any;
    try {
      row = await this.decisions.create({
        decisionCode,
        organizationId: context.organizationId,
        scenarioId: String(dto.scenarioId),
        decisionDate: dto.decisionDate,
        decision: dto.decision,
        rationale: dto.rationale.trim(),
        conditions: typeof dto.conditions === 'string' ? dto.conditions : undefined,
        recordedBy: actorEmail,
      });
    } catch (error) {
      this.handleDuplicateKey(error, 'Decision code is already in use.');
    }

    await this.audit.recordForTenant(
      this.auditContext(context, user),
      'created',
      'investment_decision',
      String(row._id),
      `Recorded investment decision ${row.decisionCode}`,
      { scenarioId: row.scenarioId, decision: row.decision },
    );

    return row;
  }
}
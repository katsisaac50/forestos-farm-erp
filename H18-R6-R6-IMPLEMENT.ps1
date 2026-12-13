
$ErrorActionPreference = "Stop"

$Repo = "C:\Users\katon\Downloads\ForestOS_Phase13_Workforce_Labour_Productivity"
if (-not (Test-Path -LiteralPath $Repo -PathType Container)) {
    throw "Repository not found: $Repo"
}
Set-Location $Repo

$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$BackupRoot = Join-Path $Repo "backups\H18-R6-R6_$Stamp"
$ReportRoot = Join-Path $Repo "reports"
New-Item -ItemType Directory -Path $BackupRoot -Force | Out-Null
New-Item -ItemType Directory -Path $ReportRoot -Force | Out-Null
$Report = Join-Path $ReportRoot "H18-R6-R6_IMPLEMENT_$Stamp.txt"

function Log([string]$Message) {
    Add-Content -LiteralPath $Report -Value $Message
}

$Targets = [ordered]@{
    "apps\api\src\investment\investment.schema.ts" = "62B1E0C57980D1F326AF1AE8D4F1B559007A218BE687A14275ED510495DF26DE"
    "apps\api\src\investment\investment.service.ts" = "7550E23637D8BB7B2AF6A4C915FBB8BC76C74995E2223380C7B34E0C18424501"
    "apps\api\src\investment\investment.controller.ts" = "22D95AEDE4D159429017BA145CE044F6227D1EC39EFA55AE4B2F1666E84D63D8"
    "apps\api\src\investment\investment.module.ts" = "456BFA370F0BF55A5683A263EF94903226370749EBF5D493F5BA67AAAF09BDA7"
}

Log "H18-R6-R6 INVESTMENT TENANT ISOLATION"
Log "Timestamp: $(Get-Date -Format o)"
Log "Repository: $Repo"
Log "Backup: $BackupRoot"
Log ""

# Verify every source file before making any change.
foreach ($Relative in $Targets.Keys) {
    $Path = Join-Path $Repo $Relative
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "Required source file missing: $Relative"
    }

    $Actual = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
    $Expected = $Targets[$Relative]

    if ($Actual -ne $Expected) {
        throw "SOURCE HASH MISMATCH: $Relative. No source files have been changed. Re-run preflight and review the current source."
    }

    Log "HASH VERIFIED: $Relative : $Actual"
}

# Create exact backups before writing.
foreach ($Relative in $Targets.Keys) {
    $Source = Join-Path $Repo $Relative
    $Destination = Join-Path $BackupRoot $Relative
    $DestinationDirectory = Split-Path $Destination -Parent
    New-Item -ItemType Directory -Path $DestinationDirectory -Force | Out-Null
    Copy-Item -LiteralPath $Source -Destination $Destination
    Log "BACKUP: $Destination"
}

$Schema = @'
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ timestamps: true })
export class InvestmentScenario {
  @Prop({ required: true, trim: true }) scenarioCode!: string;
  @Prop({ required: true, trim: true }) name!: string;
  @Prop({ required: true, index: true }) organizationId!: string;
  @Prop({ required: true, enum: ['eucalyptus','beekeeping','infrastructure','working_capital','other'] }) businessLine!: string;
  @Prop({ required: true }) startDate!: string;
  @Prop({ required: true, min: 1, max: 40 }) horizonYears!: number;
  @Prop({ required: true, min: 0 }) initialInvestmentUgx!: number;
  @Prop({ required: true, min: 0 }) annualOperatingCostUgx!: number;
  @Prop({ required: true, min: 0 }) annualRevenueUgx!: number;
  @Prop({ required: true, min: 0, max: 100 }) annualRevenueGrowthPct!: number;
  @Prop({ required: true, min: 0, max: 100 }) annualCostGrowthPct!: number;
  @Prop({ required: true, min: 0, max: 100 }) discountRatePct!: number;
  @Prop({ required: true, min: 0, max: 100 }) contingencyPct!: number;
  @Prop() residualValueUgx?: number;
  @Prop() assumptions?: string;
  @Prop({ enum: ['draft','reviewed','approved','rejected'], default: 'draft' }) status!: string;
  @Prop({ required: true }) createdBy!: string;
}

export type InvestmentScenarioDocument = HydratedDocument<InvestmentScenario>;
export const InvestmentScenarioSchema = SchemaFactory.createForClass(InvestmentScenario);

// Non-unique query indexes only. Existing deployed global unique indexes are
// intentionally not migrated or dropped in this source-only implementation.
InvestmentScenarioSchema.index({ organizationId: 1, businessLine: 1, status: 1 });
InvestmentScenarioSchema.index({ organizationId: 1, createdAt: -1 });

@Schema({ timestamps: true })
export class InvestmentDecision {
  @Prop({ required: true, trim: true }) decisionCode!: string;
  @Prop({ required: true, index: true }) organizationId!: string;
  @Prop({ required: true }) scenarioId!: string;
  @Prop({ required: true }) decisionDate!: string;
  @Prop({ required: true, enum: ['approved','rejected','deferred','needs_more_evidence'] }) decision!: string;
  @Prop({ required: true }) rationale!: string;
  @Prop() conditions?: string;
  @Prop({ required: true }) recordedBy!: string;
}

export type InvestmentDecisionDocument = HydratedDocument<InvestmentDecision>;
export const InvestmentDecisionSchema = SchemaFactory.createForClass(InvestmentDecision);

InvestmentDecisionSchema.index({ organizationId: 1, decisionDate: -1 });
InvestmentDecisionSchema.index({ organizationId: 1, scenarioId: 1 });
'@

$Service = @'
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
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

    const row: any = await this.scenarios.create({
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

    const row: any = await this.decisions.create({
      decisionCode,
      organizationId: context.organizationId,
      scenarioId: String(dto.scenarioId),
      decisionDate: dto.decisionDate,
      decision: dto.decision,
      rationale: dto.rationale.trim(),
      conditions: typeof dto.conditions === 'string' ? dto.conditions : undefined,
      recordedBy: actorEmail,
    });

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
'@

$Controller = @'
import { BadRequestException, Body, Controller, Get, Headers, Param, Patch, Post, Req } from '@nestjs/common';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { requireFinanceOrganizationAccess } from '../organizations/organization-authorization';
import { OrganizationContext } from '../organizations/organization-context';
import { InvestmentService } from './investment.service';

@Controller('investment')
export class InvestmentController {
  constructor(
    private readonly service: InvestmentService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  private async financeContext(req: any, organizationId?: string): Promise<OrganizationContext> {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;
    if (!userId) throw new BadRequestException('Authenticated user ID is missing');
    if (!organizationId) {
      throw new BadRequestException('Set X-Organization-Id to an organization you belong to');
    }

    const context = await this.organizationAccess.resolveContext(String(userId), organizationId);
    return requireFinanceOrganizationAccess(context);
  }

  @Get('dashboard')
  async dashboard(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.dashboard(await this.financeContext(req, organizationId));
  }

  @Get('scenarios')
  async scenarios(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.listScenarios(await this.financeContext(req, organizationId));
  }

  @Post('scenarios')
  async createScenario(
    @Body() body: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.createScenario(body, req.user, await this.financeContext(req, organizationId));
  }

  @Patch('scenarios/:id/status')
  async updateStatus(
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.updateStatus(id, body, req.user, await this.financeContext(req, organizationId));
  }

  @Post('decisions')
  async createDecision(
    @Body() body: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.createDecision(body, req.user, await this.financeContext(req, organizationId));
  }
}
'@

$Module = @'
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../audit/audit.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { InvestmentController } from './investment.controller';
import { InvestmentService } from './investment.service';
import { InvestmentScenario, InvestmentScenarioSchema, InvestmentDecision, InvestmentDecisionSchema } from './investment.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: InvestmentScenario.name, schema: InvestmentScenarioSchema },
      { name: InvestmentDecision.name, schema: InvestmentDecisionSchema },
    ]),
    AuditModule,
    OrganizationsModule,
  ],
  controllers: [InvestmentController],
  providers: [InvestmentService],
})
export class InvestmentModule {}
'@

$Contents = @{
    "apps\api\src\investment\investment.schema.ts" = $Schema
    "apps\api\src\investment\investment.service.ts" = $Service
    "apps\api\src\investment\investment.controller.ts" = $Controller
    "apps\api\src\investment\investment.module.ts" = $Module
}

# Write only the four hash-verified files.
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
foreach ($Relative in $Contents.Keys) {
    $Path = Join-Path $Repo $Relative
    [System.IO.File]::WriteAllText($Path, $Contents[$Relative], $Utf8NoBom)
    Log "UPDATED: $Relative"
}

# Verify the resulting files exist and calculate their hashes.
foreach ($Relative in $Contents.Keys) {
    $Path = Join-Path $Repo $Relative
    $Hash = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
    Log "NEW SHA256: $Relative : $Hash"
}

Log ""
Log "IMPLEMENTATION WRITTEN."
Log "No database connection opened."
Log "No database records changed."
Log "No indexes migrated or dropped."
Log "No Git staging or commits performed."
Log "Backup directory: $BackupRoot"

Write-Host ""
Write-Host "H18-R6-R6 IMPLEMENTATION WRITTEN" -ForegroundColor Green
Write-Host "Backup: $BackupRoot" -ForegroundColor Cyan
Write-Host "Report: $Report" -ForegroundColor Cyan
Write-Host "NEXT: Run the API build and return its complete output." -ForegroundColor Yellow

# Stage4BE-11F5-A - Integrated tenant boundary implementation
# Windows PowerShell 5.1. Timestamped backups; exact-path and anchor checks; no DB or Git mutations.
$ErrorActionPreference = "Stop"
$Root = (Get-Location).Path
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$BackupRoot = Join-Path $Root "backups\Stage4BE-11F5-A_$Stamp"
$ReportRoot = Join-Path $Root "reports"
New-Item -ItemType Directory -Force -Path $ReportRoot | Out-Null
$Report = Join-Path $ReportRoot "ForestOS_Stage4BE-11F5-A_$Stamp.txt"
Start-Transcript -Path $Report -Force | Out-Null

$Files = @(
 "apps\api\src\field-inspections\field-inspection.schema.ts",
 "apps\api\src\field-inspections\field-inspections.controller.ts",
 "apps\api\src\field-inspections\field-inspections.module.ts",
 "apps\api\src\field-inspections\field-inspections.service.ts",
 "apps\api\src\corrective-actions\corrective-action.schema.ts",
 "apps\api\src\corrective-actions\corrective-actions.controller.ts",
 "apps\api\src\corrective-actions\corrective-actions.module.ts",
 "apps\api\src\corrective-actions\corrective-actions.service.ts"
)
try {
 Write-Host "========== STAGE4BE-11F5-A: TENANT BOUNDARY IMPLEMENTATION ==========" -ForegroundColor Cyan
 if (!(Test-Path "apps\api\package.json")) { throw "Run from ForestOS repository root." }
 foreach($f in $Files) { if(!(Test-Path -LiteralPath $f)){ throw "Required source file missing: $f" } }
 $scopePath = "apps\api\src\organizations\organization-scope.ts"
 if(!(Test-Path $scopePath)){ throw "Expected tenant scope utility not found: $scopePath" }
 $scopeText = Get-Content $scopePath -Raw
 foreach($token in @("organizationFilter","organizationDocument")) {
   if($scopeText -notmatch [regex]::Escape($token)){ throw "Tenant utility missing $token; stop without editing." }
 }
 $all = @{}
 foreach($f in $Files){ $all[$f] = Get-Content -LiteralPath $f -Raw }
 if($all["apps\api\src\field-inspections\field-inspections.service.ts"] -notmatch "async create\(dto: CreateFieldInspectionDto, user: any\)") { throw "Field inspection service differs from audited source; no edits made." }
 if($all["apps\api\src\corrective-actions\corrective-actions.service.ts"] -notmatch "async createFromInspection\(inspectionId:string,d:CreateFromInspectionDto,u:any\)") { throw "Corrective action service differs from audited source; no edits made." }

 # Backup all targets before the first write.
 foreach($f in $Files) {
   $dest = Join-Path $BackupRoot $f
   New-Item -ItemType Directory -Force -Path (Split-Path $dest -Parent) | Out-Null
   Copy-Item -LiteralPath $f -Destination $dest
 }
 Write-Host "[PASS] Timestamped backup created: $BackupRoot" -ForegroundColor Green

 $new = @{}
 $new["apps\api\src\field-inspections\field-inspection.schema.ts"] = @'
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';
export type FieldInspectionDocument = HydratedDocument<FieldInspection>;

@Schema({ timestamps: true, collection: 'field_inspections' })
export class FieldInspection {
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true })
  organizationId?: string;

  @Prop({ required: true, trim: true, maxlength: 100, index: true }) title!: string;
  @Prop({ required: true, enum: ['eucalyptus', 'beekeeping', 'infrastructure', 'general'], index: true })
  activityType!: 'eucalyptus' | 'beekeeping' | 'infrastructure' | 'general';
  @Prop({ required: true, enum: ['routine', 'follow_up', 'incident'], index: true })
  inspectionType!: 'routine' | 'follow_up' | 'incident';
  @Prop({ required: true, enum: ['open', 'submitted', 'verified', 'rejected'], default: 'open', index: true })
  status!: 'open' | 'submitted' | 'verified' | 'rejected';
  @Prop({ required: true, trim: true, maxlength: 120, index: true }) assignedTo!: string;
  @Prop({ required: true, trim: true, maxlength: 100, index: true }) locationLabel!: string;
  @Prop({ required: true, min: -90, max: 90 }) latitude!: number;
  @Prop({ required: true, min: -180, max: 180 }) longitude!: number;
  @Prop({ trim: true, maxlength: 40 }) blockCode?: string;
  @Prop({ trim: true, maxlength: 1000 }) checklistSummary?: string;
  @Prop({ trim: true, maxlength: 1000 }) findings?: string;
  @Prop({ trim: true, maxlength: 1000 }) correctiveAction?: string;
  @Prop({ trim: true, maxlength: 500 }) evidenceReference?: string;
  @Prop({ trim: true, maxlength: 500 }) reviewNote?: string;
  @Prop() submittedAt?: Date;
  @Prop() reviewedAt?: Date;
  @Prop() reviewedBy?: string;
  @Prop({ required: true }) createdBy!: string;
}
export const FieldInspectionSchema = SchemaFactory.createForClass(FieldInspection);
FieldInspectionSchema.index({ organizationId: 1, createdAt: -1 });
FieldInspectionSchema.index({ organizationId: 1, assignedTo: 1, createdAt: -1 });
'@

 $new["apps\api\src\corrective-actions\corrective-action.schema.ts"] = @'
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';
export type CorrectiveActionDocument = HydratedDocument<CorrectiveAction>;
@Schema({ timestamps: true, collection: 'corrective_actions' })
export class CorrectiveAction {
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true }) organizationId?: string;
  @Prop({ required:true,trim:true,maxlength:120,index:true }) title!:string;
  @Prop({ required:true,trim:true,maxlength:1000 }) description!:string;
  @Prop({ required:true,enum:['low','medium','high','critical'],default:'medium',index:true }) priority!:'low'|'medium'|'high'|'critical';
  @Prop({ required:true,enum:['open','in_progress','submitted','closed'],default:'open',index:true }) status!:'open'|'in_progress'|'submitted'|'closed';
  @Prop({ required:true,trim:true,maxlength:120,index:true }) assignedTo!:string;
  @Prop({ trim:true,maxlength:100 }) farmBlock?:string;
  @Prop({ trim:true,maxlength:120 }) locationLabel?:string;
  @Prop({ trim:true,maxlength:80,index:true }) sourceInspectionId?:string;
  @Prop({ trim:true,maxlength:1000 }) completionNote?:string;
  @Prop({ trim:true,maxlength:500 }) reviewNote?:string;
  @Prop({ required:true }) dueAt!:Date;
  @Prop() submittedAt?:Date;
  @Prop() closedAt?:Date;
  @Prop() closedBy?:string;
  @Prop({ required:true }) createdBy!:string;
}
export const CorrectiveActionSchema=SchemaFactory.createForClass(CorrectiveAction);
CorrectiveActionSchema.index({ organizationId: 1, dueAt: 1 });
CorrectiveActionSchema.index({ organizationId: 1, assignedTo: 1, dueAt: 1 });
CorrectiveActionSchema.index({ organizationId: 1, sourceInspectionId: 1, status: 1 });
'@

 $new["apps\api\src\field-inspections\field-inspections.controller.ts"] = @'
import { BadRequestException, ForbiddenException, Body, Controller, Get, Headers, Param, Post, Req } from '@nestjs/common';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { hasOrganizationRole, OrganizationContext } from '../organizations/organization-context';
import { FieldInspectionsService } from './field-inspections.service';
import { CreateFieldInspectionDto, ReviewFieldInspectionDto, SubmitFieldInspectionDto } from './dto';

@Controller('field-inspections')
export class FieldInspectionsController {
  constructor(
    private readonly service: FieldInspectionsService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}
  private async context(req: any, organizationId?: string): Promise<OrganizationContext> {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;
    if (!userId) throw new BadRequestException('Authenticated user ID is missing');
    if (!organizationId) throw new BadRequestException('Set X-Organization-Id to an organization you belong to');
    return this.organizationAccess.resolveContext(userId, organizationId);
  }
  private authorize(context: OrganizationContext, roles: string[]) {
    if (!hasOrganizationRole(context, roles)) throw new ForbiddenException('Your organization membership does not permit this operation');
  }
  @Get()
  async list(@Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId);
    return this.service.list(context, req.user);
  }
  @Post()
  async create(@Body() dto: CreateFieldInspectionDto, @Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId);
    this.authorize(context, ['owner','admin','manager','field_worker']);
    return this.service.create(dto, req.user, context);
  }
  @Post(':id/submit')
  async submit(@Param('id') id: string, @Body() dto: SubmitFieldInspectionDto, @Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId);
    return this.service.submit(id, dto, req.user, context);
  }
  @Post(':id/review')
  async review(@Param('id') id: string, @Body() dto: ReviewFieldInspectionDto, @Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId);
    this.authorize(context, ['owner','admin','manager']);
    return this.service.review(id, dto, req.user, context);
  }
}
'@

 $new["apps\api\src\corrective-actions\corrective-actions.controller.ts"] = @'
import { BadRequestException, ForbiddenException, Body, Controller, Get, Headers, Param, Post, Req } from '@nestjs/common';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { hasOrganizationRole, OrganizationContext } from '../organizations/organization-context';
import { CorrectiveActionsService } from './corrective-actions.service';
import { CreateCorrectiveActionDto, CreateFromInspectionDto, ReviewCorrectiveActionDto, UpdateCorrectiveActionDto } from './dto';

@Controller('corrective-actions')
export class CorrectiveActionsController {
  constructor(private readonly service: CorrectiveActionsService, private readonly organizationAccess: OrganizationAccessService) {}
  private async context(req: any, organizationId?: string): Promise<OrganizationContext> {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;
    if (!userId) throw new BadRequestException('Authenticated user ID is missing');
    if (!organizationId) throw new BadRequestException('Set X-Organization-Id to an organization you belong to');
    return this.organizationAccess.resolveContext(userId, organizationId);
  }
  private authorize(context: OrganizationContext, roles: string[]) {
    if (!hasOrganizationRole(context, roles)) throw new ForbiddenException('Your organization membership does not permit this operation');
  }
  @Get()
  async list(@Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId); return this.service.list(req.user, context);
  }
  @Get('analytics')
  async analytics(@Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId); return this.service.analytics(req.user, context);
  }
  @Post()
  async create(@Body() dto: CreateCorrectiveActionDto, @Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId); return this.service.create(dto, req.user, context);
  }
  @Post('from-inspection/:inspectionId')
  async createFromInspection(@Param('inspectionId') inspectionId: string, @Body() dto: CreateFromInspectionDto, @Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId); return this.service.createFromInspection(inspectionId, dto, req.user, context);
  }
  @Post(':id/update')
  async update(@Param('id') id: string, @Body() dto: UpdateCorrectiveActionDto, @Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId); return this.service.update(id, dto, req.user, context);
  }
  @Post(':id/review')
  async review(@Param('id') id: string, @Body() dto: ReviewCorrectiveActionDto, @Req() req: any, @Headers('x-organization-id') orgId?: string) {
    const context = await this.context(req, orgId); this.authorize(context, ['owner','admin','manager']);
    return this.service.review(id, dto, req.user, context);
  }
}
'@

 $new["apps\api\src\field-inspections\field-inspections.module.ts"] = @'
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { OrganizationsModule } from '../organizations/organizations.module';
import { AuditModule } from '../audit/audit.module';
import { FieldInspectionsController } from './field-inspections.controller';
import { FieldInspectionsService } from './field-inspections.service';
import { FieldInspection, FieldInspectionSchema } from './field-inspection.schema';
@Module({
  imports: [MongooseModule.forFeature([{ name: FieldInspection.name, schema: FieldInspectionSchema }]), OrganizationsModule, AuditModule],
  controllers: [FieldInspectionsController],
  providers: [FieldInspectionsService],
})
export class FieldInspectionsModule {}
'@
 $new["apps\api\src\corrective-actions\corrective-actions.module.ts"] = @'
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { OrganizationsModule } from '../organizations/organizations.module';
import { AuditModule } from '../audit/audit.module';
import { CorrectiveActionsController } from './corrective-actions.controller';
import { CorrectiveActionsService } from './corrective-actions.service';
import { CorrectiveAction, CorrectiveActionSchema } from './corrective-action.schema';
import { FieldInspection, FieldInspectionSchema } from '../field-inspections/field-inspection.schema';
@Module({
  imports: [MongooseModule.forFeature([{ name: CorrectiveAction.name, schema: CorrectiveActionSchema }, { name: FieldInspection.name, schema: FieldInspectionSchema }]), OrganizationsModule, AuditModule],
  controllers: [CorrectiveActionsController],
  providers: [CorrectiveActionsService],
})
export class CorrectiveActionsModule {}
'@

 # Service rewrites deliberately use the established organizationFilter helper and
 # preserve the current response shape, state transitions and endpoint semantics.
 $new["apps\api\src\field-inspections\field-inspections.service.ts"] = @'
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, ClientSession } from 'mongoose';
import { CreateFieldInspectionDto, ReviewFieldInspectionDto, SubmitFieldInspectionDto } from './dto';
import { FieldInspection, FieldInspectionDocument } from './field-inspection.schema';
import { OrganizationContext, requireOrganizationContext, hasOrganizationRole } from '../organizations/organization-context';
import { organizationDocument, organizationFilter } from '../organizations/organization-scope';
import { AuditService } from '../audit/audit.service';
import { UnitOfWork } from '../common/unit-of-work';

@Injectable()
export class FieldInspectionsService {
  constructor(
    @InjectModel(FieldInspection.name) private readonly model: Model<FieldInspectionDocument>,
    private readonly audit: AuditService,
    private readonly uow: UnitOfWork,
  ) {}
  private actor(user: any): string {
    const value = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
    if (!value) throw new BadRequestException('Authenticated actor email is required');
    return value;
  }
  private assertCoords(lat: number, lon: number) {
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      throw new BadRequestException('Coordinates are outside valid latitude/longitude ranges.');
    }
  }
  private canManage(context: OrganizationContext) { return hasOrganizationRole(context, ['owner','admin','manager']); }
  async create(dto: CreateFieldInspectionDto, user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext); const actorEmail = this.actor(user);
    this.assertCoords(dto.latitude, dto.longitude);
    const assignedTo = dto.assignedTo.trim(); if (!assignedTo) throw new BadRequestException('Assigned worker is required.');
    return this.uow.run(async (session: ClientSession) => {
      const payload = organizationDocument(context, {
        ...dto, title: dto.title.trim(), assignedTo, locationLabel: dto.locationLabel.trim(),
        blockCode: dto.blockCode?.trim() || undefined, checklistSummary: dto.checklistSummary?.trim() || undefined,
        createdBy: actorEmail, status: 'open',
      } as Record<string, unknown>);
      const [row] = await this.model.create([payload], { session });
      await this.audit.recordForTenant({ tenantId: context.organizationId, actorEmail }, 'created', 'field_inspection', String(row._id), `Created field inspection ${row.title}`, { organizationId: context.organizationId }, session);
      return row;
    });
  }
  async list(rawContext: OrganizationContext, user: any) {
    const context = requireOrganizationContext(rawContext);
    const query = this.canManage(context) ? {} : { assignedTo: this.actor(user) };
    return this.model.find(organizationFilter(context, query)).sort({ createdAt: -1 }).limit(1000).lean();
  }
  async submit(id: string, dto: SubmitFieldInspectionDto, user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext); const actorEmail = this.actor(user);
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid field inspection id.');
    return this.uow.run(async (session: ClientSession) => {
      const record = await this.model.findOne(organizationFilter(context, { _id: id })).session(session);
      if (!record) throw new NotFoundException('Field inspection not found.');
      if (!this.canManage(context) && record.assignedTo.toLowerCase() !== actorEmail.toLowerCase()) throw new ForbiddenException('You can submit only inspections assigned to your account.');
      if (!['open','rejected'].includes(record.status)) throw new BadRequestException('Only open or rejected inspections can be submitted.');
      record.findings = dto.findings?.trim() || ''; record.correctiveAction = dto.correctiveAction?.trim() || '';
      record.evidenceReference = dto.evidenceReference?.trim() || ''; record.status = 'submitted';
      record.submittedAt = new Date(); record.reviewNote = '';
      await record.save({ session });
      await this.audit.recordForTenant({ tenantId: context.organizationId, actorEmail }, 'submitted', 'field_inspection', String(record._id), `Submitted field inspection ${record.title}`, { organizationId: context.organizationId }, session);
      return record;
    });
  }
  async review(id: string, dto: ReviewFieldInspectionDto, user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext); const actorEmail = this.actor(user);
    if (!this.canManage(context)) throw new ForbiddenException('Organisation manager access is required to review inspections.');
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid field inspection id.');
    return this.uow.run(async (session: ClientSession) => {
      const record = await this.model.findOne(organizationFilter(context, { _id: id })).session(session);
      if (!record) throw new NotFoundException('Field inspection not found.');
      if (record.status !== 'submitted') throw new BadRequestException('Only submitted inspections can be reviewed.');
      if (!dto.reviewNote.trim()) throw new BadRequestException('A review note is required.');
      record.status = dto.status; record.reviewNote = dto.reviewNote.trim(); record.reviewedAt = new Date(); record.reviewedBy = actorEmail;
      await record.save({ session });
      await this.audit.recordForTenant({ tenantId: context.organizationId, actorEmail }, 'reviewed', 'field_inspection', String(record._id), `Reviewed field inspection ${record.title}`, { organizationId: context.organizationId, status: dto.status }, session);
      return record;
    });
  }
}
'@

 $new["apps\api\src\corrective-actions\corrective-actions.service.ts"] = @'
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { CreateCorrectiveActionDto, CreateFromInspectionDto, ReviewCorrectiveActionDto, UpdateCorrectiveActionDto } from './dto';
import { FieldInspection, FieldInspectionDocument } from '../field-inspections/field-inspection.schema';
import { CorrectiveAction, CorrectiveActionDocument } from './corrective-action.schema';
import { OrganizationContext, requireOrganizationContext, hasOrganizationRole } from '../organizations/organization-context';
import { organizationDocument, organizationFilter } from '../organizations/organization-scope';
import { AuditService } from '../audit/audit.service';
import { UnitOfWork } from '../common/unit-of-work';

@Injectable()
export class CorrectiveActionsService {
  constructor(
    @InjectModel(CorrectiveAction.name) private readonly model: Model<CorrectiveActionDocument>,
    @InjectModel(FieldInspection.name) private readonly inspections: Model<FieldInspectionDocument>,
    private readonly audit: AuditService,
    private readonly uow: UnitOfWork,
  ) {}
  private actor(user: any): string {
    const email = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
    if (!email) throw new BadRequestException('Authenticated actor email is required');
    return email;
  }
  private canManage(context: OrganizationContext) { return hasOrganizationRole(context, ['owner','admin','manager']); }
  private async createRecord(data: Record<string, unknown>, context: OrganizationContext, actorEmail: string, session: ClientSession) {
    const payload = organizationDocument(context, { ...data, createdBy: actorEmail } as Record<string, unknown>);
    const [row] = await this.model.create([payload], { session });
    await this.audit.recordForTenant({ tenantId: context.organizationId, actorEmail }, 'created', 'corrective_action', String(row._id), `Created corrective action ${row.title}`, { organizationId: context.organizationId, sourceInspectionId: row.sourceInspectionId || null }, session);
    return row;
  }
  async create(dto: CreateCorrectiveActionDto, user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext); const actorEmail = this.actor(user);
    const assignedTo = dto.assignedTo.trim(); if (!assignedTo) throw new BadRequestException('Assigned worker is required.');
    const dueAt = new Date(dto.dueAt); if (!Number.isFinite(dueAt.getTime())) throw new BadRequestException('Invalid due date.');
    return this.uow.run(async (session) => {
      if (dto.sourceInspectionId) {
        if (!Types.ObjectId.isValid(dto.sourceInspectionId)) throw new BadRequestException('Invalid source inspection id.');
        const source = await this.inspections.findOne(organizationFilter(context, { _id: dto.sourceInspectionId })).session(session).lean();
        if (!source) throw new NotFoundException('Source inspection not found in this organisation.');
      }
      return this.createRecord({
        title: dto.title.trim(), description: dto.description.trim(), priority: dto.priority, assignedTo, dueAt,
        farmBlock: dto.farmBlock?.trim() || undefined, locationLabel: dto.locationLabel?.trim() || undefined,
        sourceInspectionId: dto.sourceInspectionId?.trim() || undefined, status: 'open',
      }, context, actorEmail, session);
    });
  }
  async createFromInspection(inspectionId: string, dto: CreateFromInspectionDto, user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext); const actorEmail = this.actor(user);
    if (!Types.ObjectId.isValid(inspectionId)) throw new BadRequestException('Invalid field inspection id.');
    const assignedTo = String(dto.assignedTo || '').trim(); if (!assignedTo) throw new BadRequestException('Assigned worker is required.');
    const dueAt = new Date(dto.dueAt); if (!Number.isFinite(dueAt.getTime())) throw new BadRequestException('Invalid due date.');
    return this.uow.run(async (session) => {
      const inspection: any = await this.inspections.findOne(organizationFilter(context, { _id: inspectionId })).session(session).lean();
      if (!inspection) throw new NotFoundException('Field inspection not found.');
      if (!this.canManage(context) && String(inspection.assignedTo || '').toLowerCase() !== actorEmail.toLowerCase()) throw new ForbiddenException('You can create actions only from inspections assigned to your account.');
      if (!['submitted','verified','rejected'].includes(inspection.status)) throw new BadRequestException('Inspection must be submitted, verified or rejected before an action can be created.');
      const existing = await this.model.findOne(organizationFilter(context, { sourceInspectionId: String(inspection._id), status: { $ne: 'closed' } })).session(session).lean();
      if (existing) throw new BadRequestException('An unresolved corrective action already exists for this inspection. Close it before creating a follow-up.');
      const findings = String(inspection.findings || '').trim(); const recommendation = String(inspection.correctiveAction || '').trim();
      const title = ('Follow-up: ' + String(inspection.title || 'Field inspection')).slice(0,120);
      const description = [findings ? `Finding: ${findings}` : '', recommendation ? `Recommended action: ${recommendation}` : '', !findings && !recommendation ? 'Follow up on the inspection findings and document the corrective work.' : ''].filter(Boolean).join('\n').slice(0,1000);
      return this.createRecord({ title, description, priority: dto.priority, assignedTo, dueAt, farmBlock: inspection.blockCode?.trim() || undefined, locationLabel: inspection.locationLabel?.trim() || undefined, sourceInspectionId: String(inspection._id), status: 'open' }, context, actorEmail, session);
    });
  }
  async list(user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const q = this.canManage(context) ? {} : { assignedTo: this.actor(user) };
    const rows = await this.model.find(organizationFilter(context, q)).sort({ dueAt: 1 }).limit(2000).lean();
    const now = Date.now(); return rows.map((r: any) => ({ ...r, overdue: r.status !== 'closed' && new Date(r.dueAt).getTime() < now }));
  }
  async update(id: string, dto: UpdateCorrectiveActionDto, user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext); const actorEmail = this.actor(user);
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid corrective action id.');
    return this.uow.run(async (session) => {
      const row = await this.model.findOne(organizationFilter(context, { _id: id })).session(session);
      if (!row) throw new NotFoundException('Corrective action not found.');
      if (!this.canManage(context) && row.assignedTo.toLowerCase() !== actorEmail.toLowerCase()) throw new ForbiddenException('You can update only actions assigned to your account.');
      if (row.status === 'closed') throw new BadRequestException('Closed actions cannot be edited.');
      if (dto.status === 'submitted' && !dto.completionNote?.trim()) throw new BadRequestException('Add a completion note before submission.');
      row.status = dto.status; if (dto.completionNote !== undefined) row.completionNote = dto.completionNote.trim();
      if (dto.status === 'submitted') row.submittedAt = new Date(); if (dto.status === 'in_progress') row.reviewNote = '';
      await row.save({ session });
      await this.audit.recordForTenant({ tenantId: context.organizationId, actorEmail }, 'updated', 'corrective_action', String(row._id), `Updated corrective action ${row.title}`, { organizationId: context.organizationId, status: dto.status }, session);
      return row;
    });
  }
  async review(id: string, dto: ReviewCorrectiveActionDto, user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext); const actorEmail = this.actor(user);
    if (!this.canManage(context)) throw new ForbiddenException('Organisation manager access is required.');
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid corrective action id.');
    return this.uow.run(async (session) => {
      const row = await this.model.findOne(organizationFilter(context, { _id: id })).session(session);
      if (!row) throw new NotFoundException('Corrective action not found.');
      if (row.status !== 'submitted') throw new BadRequestException('Only submitted actions can be reviewed.');
      if (!dto.reviewNote.trim()) throw new BadRequestException('Review note is required.');
      row.status = dto.status; row.reviewNote = dto.reviewNote.trim();
      if (dto.status === 'closed') { row.closedAt = new Date(); row.closedBy = actorEmail; }
      else { row.closedAt = undefined; row.closedBy = undefined; }
      await row.save({ session });
      await this.audit.recordForTenant({ tenantId: context.organizationId, actorEmail }, 'reviewed', 'corrective_action', String(row._id), `Reviewed corrective action ${row.title}`, { organizationId: context.organizationId, status: dto.status }, session);
      return row;
    });
  }
  async analytics(user: any, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const q = this.canManage(context) ? {} : { assignedTo: this.actor(user) };
    const rows = await this.model.find(organizationFilter(context, q)).limit(5000).lean() as any[];
    const status: any = { open: 0, in_progress: 0, submitted: 0, closed: 0 };
    const priority: any = { low: 0, medium: 0, high: 0, critical: 0 }; const blocks: any = {};
    let overdue = 0, onTime = 0, late = 0; const now = Date.now();
    for (const row of rows) {
      if (status[row.status] !== undefined) status[row.status]++;
      if (priority[row.priority] !== undefined) priority[row.priority]++;
      const block = row.farmBlock || row.locationLabel || 'Unassigned location'; blocks[block] = (blocks[block] || 0) + 1;
      if (row.status !== 'closed' && new Date(row.dueAt).getTime() < now) overdue++;
      if (row.status === 'closed' && row.closedAt) { if (new Date(row.closedAt).getTime() <= new Date(row.dueAt).getTime()) onTime++; else late++; }
    }
    return { total: rows.length, byStatus: status, byPriority: priority, byBlock: blocks, overdue, closedOnTime: onTime, closedLate: late,
      completionRate: rows.length ? Math.round(status.closed / rows.length * 100) : 0,
      onTimeClosureRate: onTime + late ? Math.round(onTime / (onTime + late) * 100) : null, generatedAt: new Date().toISOString() };
  }
}
'@

 # Ensure no target file changed since audit by verifying exact service signatures above.
 foreach($f in $Files) {
   Set-Content -LiteralPath $f -Value $new[$f] -Encoding UTF8
   Write-Host "[UPDATED] $f"
 }
 Write-Host "`n[PASS] Stage4BE-11F5-A source implementation written." -ForegroundColor Green
 Write-Host "[IMPORTANT] organizationId remains optional in schemas for legacy compatibility; all new service writes stamp trusted organisation context."
 Write-Host "[IMPORTANT] No legacy records were backfilled, deleted, or reassigned."
 Write-Host "[NEXT] Run API build and focused/full tests; do not commit until verification passes."
}
catch {
 Write-Host "`n[ERROR] $($_.Exception.Message)" -ForegroundColor Red
 Write-Host "If failure occurred before [UPDATED], no target source files were changed. If during write, restore only from: $BackupRoot"
 throw
}
finally { Stop-Transcript | Out-Null }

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

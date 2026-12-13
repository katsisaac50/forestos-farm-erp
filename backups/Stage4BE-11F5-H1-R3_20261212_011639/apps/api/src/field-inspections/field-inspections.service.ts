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

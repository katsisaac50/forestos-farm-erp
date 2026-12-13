import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { UnitOfWork } from '../common/unit-of-work';
import {
  OrganizationContext,
  requireOrganizationContext,
} from '../organizations/organization-context';
import { organizationFilter } from '../organizations/organization-scope';
import { FinancialInvestigationCase } from './financial-investigation-case.schema';
import { FinancialInvestigationCaseEvent } from './financial-investigation-case-event.schema';
import { CreateInvestigationCaseDto, UpdateInvestigationCaseDto } from './dto';

@Injectable()
export class FinancialInvestigationCasesService {
  constructor(
    @InjectModel(FinancialInvestigationCase.name)
    private readonly cases: Model<FinancialInvestigationCase>,
    @InjectModel(FinancialInvestigationCaseEvent.name)
    private readonly events: Model<FinancialInvestigationCaseEvent>,
    private readonly audit: AuditService,
    private readonly uow: UnitOfWork,
  ) {}

  private actorEmail(value: string): string {
    const actor = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (!actor) throw new BadRequestException('Authenticated actor email is required.');
    return actor;
  }

  private async loadCaseWithEvents(
    id: string,
    context: OrganizationContext,
    session?: ClientSession,
  ) {
    const caseQuery = this.cases.findOne(
      organizationFilter(context, { _id: id }),
    );

    if (session) caseQuery.session(session);

    const record = await caseQuery.lean();
    if (!record) throw new NotFoundException('Case not found');

    const eventQuery = this.events.find(
      organizationFilter(context, { caseId: String(record._id) }),
    ).sort({ createdAt: 1 }).limit(1000);

    if (session) eventQuery.session(session);

    const events = await eventQuery.lean();
    return { ...record, events };
  }

  private async recordAudit(
    context: OrganizationContext,
    actorEmail: string,
    action: string,
    caseId: string,
    summary: string,
    metadata: Record<string, unknown>,
    session: ClientSession,
  ) {
    await this.audit.recordForTenant(
      { tenantId: context.organizationId, actorEmail },
      action,
      'financial_investigation_case',
      caseId,
      summary,
      { organizationId: context.organizationId, ...metadata },
      session,
    );
  }

  async list(
    status: string | undefined,
    severity: string | undefined,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);

    if (status && !['open','under_investigation','awaiting_evidence','resolved','closed'].includes(status)) {
      throw new BadRequestException('Invalid status filter');
    }

    if (severity && !['critical','high','review','medium','low'].includes(severity)) {
      throw new BadRequestException('Invalid severity filter');
    }

    const filter: Record<string, any> = {};
    if (status) filter.status = status;
    if (severity) filter.severity = severity;

    return this.cases.find(organizationFilter(context, filter))
      .sort({ updatedAt: -1 })
      .limit(500)
      .lean();
  }

  async get(id: string, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    return this.loadCaseWithEvents(id, context);
  }

  async create(
    dto: CreateInvestigationCaseDto,
    rawActor: string,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actor = this.actorEmail(rawActor);

    // Explicit allowlist: never accept organizationId or createdBy from the payload.
    const safe = {
      caseCode: dto.caseCode.trim(),
      title: dto.title.trim(),
      severity: dto.severity,
      description: dto.description.trim(),
      sourceType: dto.sourceType.trim(),
      sourceReference: dto.sourceReference.trim(),
      assignedTo: dto.assignedTo?.trim() || undefined,
    };

    const needsReview = safe.severity === 'critical' || safe.severity === 'high';

    return this.uow.run(async (session: ClientSession) => {
      const [record] = await this.cases.create([{
        ...safe,
        organizationId: context.organizationId,
        status: 'open',
        createdBy: actor,
        lastUpdatedBy: actor,
        recordVersion: 1,
        secondReviewRequired: needsReview,
      }], { session });

      const caseId = String(record._id);
      const eventRows: any[] = [{
        organizationId: context.organizationId,
        caseId,
        caseCode: record.caseCode,
        eventType: 'created',
        actor,
        reason: 'Investigation case created',
        newValue: 'open',
      }];

      if (record.assignedTo) {
        eventRows.push({
          organizationId: context.organizationId,
          caseId,
          caseCode: record.caseCode,
          eventType: 'assigned',
          actor,
          reason: 'Initial assignment',
          newValue: record.assignedTo,
        });
      }

      await this.events.create(eventRows, { session });

      await this.recordAudit(
        context,
        actor,
        'created',
        caseId,
        `Created investigation case ${record.caseCode}`,
        { caseCode: record.caseCode, severity: record.severity },
        session,
      );

      return this.loadCaseWithEvents(caseId, context, session);
    });
  }

  async update(
    id: string,
    dto: UpdateInvestigationCaseDto,
    rawActor: string,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actor = this.actorEmail(rawActor);

    return this.uow.run(async (session: ClientSession) => {
      const record = await this.cases.findOne(
        organizationFilter(context, { _id: id }),
      ).session(session);

      if (!record) throw new NotFoundException('Case not found');

      if (
        dto.expectedVersion !== undefined &&
        dto.expectedVersion !== record.recordVersion
      ) {
        throw new ConflictException('Case changed. Refresh and retry.');
      }

      if (record.status === 'closed' && dto.status && dto.status !== 'closed') {
        throw new ConflictException('Use reopen action for closed cases.');
      }

      if (
        dto.status === 'closed' &&
        record.secondReviewRequired &&
        !record.secondReviewedBy
      ) {
        throw new BadRequestException('Independent second review required before closure.');
      }

      const pendingEvents: any[] = [];

      if (dto.assignedTo !== undefined && dto.assignedTo !== record.assignedTo) {
        pendingEvents.push({
          eventType: 'assigned',
          reason: 'Assignment updated',
          previousValue: record.assignedTo || '',
          newValue: dto.assignedTo,
        });
        record.assignedTo = dto.assignedTo;
      }

      if (dto.status && dto.status !== record.status) {
        pendingEvents.push({
          eventType: dto.status === 'closed' ? 'closed' : 'status_changed',
          reason: dto.note || 'Status updated',
          previousValue: record.status,
          newValue: dto.status,
        });
        record.status = dto.status;
      }

      if (dto.evidenceReference?.trim()) {
        pendingEvents.push({
          eventType: 'evidence_added',
          reason: dto.note || 'Evidence reference added',
          evidenceReference: dto.evidenceReference.trim(),
        });
        record.evidenceReference = dto.evidenceReference.trim();
      }

      if (dto.resolutionSummary?.trim()) {
        if (!['resolved', 'closed'].includes(dto.status || record.status)) {
          throw new BadRequestException(
            'Set status to resolved or closed before adding resolution summary.',
          );
        }

        pendingEvents.push({
          eventType: 'resolution_proposed',
          reason: dto.note || 'Resolution summary added',
          newValue: dto.resolutionSummary.trim(),
        });
        record.resolutionSummary = dto.resolutionSummary.trim();
      }

      if (dto.closeReason !== undefined) {
        record.closeReason = dto.closeReason.trim();
      }

      if (dto.note?.trim()) {
        pendingEvents.push({
          eventType: 'note_added',
          reason: dto.note.trim(),
        });
      }

      if (!pendingEvents.length && dto.closeReason === undefined) {
        throw new BadRequestException('No case changes supplied.');
      }

      record.recordVersion += 1;
      record.lastUpdatedBy = actor;
      await record.save({ session });

      if (pendingEvents.length) {
        await this.events.create(
          pendingEvents.map((event) => ({
            ...event,
            organizationId: context.organizationId,
            caseId: String(record._id),
            caseCode: record.caseCode,
            actor,
          })),
          { session },
        );
      }

      await this.recordAudit(
        context,
        actor,
        'updated',
        String(record._id),
        `Updated investigation case ${record.caseCode}`,
        {
          recordVersion: record.recordVersion,
          eventTypes: pendingEvents.map((event) => event.eventType),
        },
        session,
      );

      return this.loadCaseWithEvents(String(record._id), context, session);
    });
  }

  async secondReview(
    id: string,
    rawActor: string,
    reason: string,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actor = this.actorEmail(rawActor);

    if (!reason?.trim()) {
      throw new BadRequestException('Second-review reason required.');
    }

    return this.uow.run(async (session: ClientSession) => {
      const record = await this.cases.findOne(
        organizationFilter(context, { _id: id }),
      ).session(session);

      if (!record) throw new NotFoundException('Case not found');
      if (!record.secondReviewRequired) {
        throw new BadRequestException('Second review not required.');
      }
      if (record.createdBy === actor) {
        throw new BadRequestException('Creator cannot independently review own case.');
      }

      record.secondReviewedBy = actor;
      record.secondReviewedAt = new Date();
      record.recordVersion += 1;
      record.lastUpdatedBy = actor;
      await record.save({ session });

      await this.events.create([{
        organizationId: context.organizationId,
        caseId: String(record._id),
        caseCode: record.caseCode,
        eventType: 'second_reviewed',
        actor,
        reason: reason.trim(),
      }], { session });

      await this.recordAudit(
        context,
        actor,
        'second_reviewed',
        String(record._id),
        `Second review completed for case ${record.caseCode}`,
        { recordVersion: record.recordVersion },
        session,
      );

      return this.loadCaseWithEvents(String(record._id), context, session);
    });
  }

  async reopen(
    id: string,
    rawActor: string,
    reason: string,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const actor = this.actorEmail(rawActor);

    if (!reason?.trim()) {
      throw new BadRequestException('Reopen reason required.');
    }

    return this.uow.run(async (session: ClientSession) => {
      const record = await this.cases.findOne(
        organizationFilter(context, { _id: id }),
      ).session(session);

      if (!record) throw new NotFoundException('Case not found');

      if (!['resolved', 'closed'].includes(record.status)) {
        throw new BadRequestException('Only resolved/closed cases can be reopened.');
      }

      const previous = record.status;
      record.status = 'open';
      record.secondReviewedBy = undefined;
      record.secondReviewedAt = undefined;
      record.recordVersion += 1;
      record.lastUpdatedBy = actor;
      await record.save({ session });

      await this.events.create([{
        organizationId: context.organizationId,
        caseId: String(record._id),
        caseCode: record.caseCode,
        eventType: 'reopened',
        actor,
        reason: reason.trim(),
        previousValue: previous,
        newValue: 'open',
      }], { session });

      await this.recordAudit(
        context,
        actor,
        'reopened',
        String(record._id),
        `Reopened investigation case ${record.caseCode}`,
        { previousStatus: previous, recordVersion: record.recordVersion },
        session,
      );

      return this.loadCaseWithEvents(String(record._id), context, session);
    });
  }
}
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { UnitOfWork } from '../common/unit-of-work';
import {
  OrganizationContext,
  requireOrganizationContext,
} from '../organizations/organization-context';
import { organizationFilter } from '../organizations/organization-scope';
import {
  CreateFinancialInvestigationDto,
  UpdateFinancialInvestigationDto,
} from './dto';
import { FinancialInvestigation } from './financial-investigation.schema';

@Injectable()
export class FinancialInvestigationService {
  constructor(
    @InjectModel(FinancialInvestigation.name)
    private readonly model: Model<FinancialInvestigation>,
    private readonly audit: AuditService,
    private readonly uow: UnitOfWork,
  ) {}

  private actorEmail(actor: string): string {
    const email =
      typeof actor === 'string' ? actor.trim().toLowerCase() : '';

    if (!email) {
      throw new BadRequestException('Authenticated user email is missing');
    }

    return email;
  }

  private safeDto(dto: any, allowedFields: readonly string[]): Record<string, any> {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException('A valid request body is required');
    }

    const safe: Record<string, any> = {};

    for (const field of allowedFields) {
      if (dto[field] !== undefined) {
        safe[field] = dto[field];
      }
    }

    return safe;
  }

  async list(
    month: string | undefined,
    status: string | undefined,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);

    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new BadRequestException('month must use YYYY-MM format');
    }

    const filter: Record<string, any> = {};
    if (month) filter.month = month;
    if (status) filter.status = status;

    return this.model
      .find(organizationFilter(context, filter))
      .sort({ dueDate: 1, createdAt: -1 })
      .limit(500)
      .lean();
  }

  async create(
    dto: CreateFinancialInvestigationDto,
    actor: string,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const email = this.actorEmail(actor);

    const safe = this.safeDto(dto, [
      'month',
      'exceptionType',
      'sourceReference',
      'title',
      'description',
      'priority',
      'assignedTo',
      'dueDate',
      'evidenceReference',
    ]);

    if (!safe.month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(safe.month)) {
      throw new BadRequestException('month must use YYYY-MM format');
    }

    const due = new Date(safe.dueDate);
    if (!Number.isFinite(due.getTime())) {
      throw new BadRequestException('Invalid due date');
    }

    const investigationId = randomUUID();
    const now = new Date();

    const item = await this.uow.run(async (session) => {
      const [created] = await this.model.create(
        [
          {
            ...safe,
            organizationId: context.organizationId,
            investigationId,
            dueDate: due,
            status: 'Open',
            history: [
              {
                at: now,
                actor: email,
                action: 'CREATED',
                details: 'Investigation opened',
              },
            ],
          },
        ],
        { session },
      );

      await this.audit.recordForTenant(
        {
          tenantId: context.organizationId,
          actorEmail: email,
        },
        'created',
        'FinancialInvestigation',
        created.investigationId,
        `Opened investigation: ${created.title}`,
        {
          organizationId: context.organizationId,
          month: created.month,
          exceptionType: created.exceptionType,
          priority: created.priority,
        },
        session,
      );

      return created;
    });

    return item.toObject();
  }

  async update(
    id: string,
    dto: UpdateFinancialInvestigationDto,
    actor: string,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);
    const email = this.actorEmail(actor);

    const safe = this.safeDto(dto, [
      'priority',
      'status',
      'assignedTo',
      'dueDate',
      'evidenceReference',
      'resolutionNote',
      'reviewNote',
    ]);

    const item = await this.uow.run(async (session) => {
      const investigation = await this.model
        .findOne(
          organizationFilter(context, {
            investigationId: id,
          }),
        )
        .session(session);

      if (!investigation) {
        throw new NotFoundException('Investigation not found');
      }

      if (
        safe.status === 'Resolved' &&
        !String(safe.resolutionNote || investigation.resolutionNote || '').trim()
      ) {
        throw new BadRequestException(
          'A resolution note is required before marking resolved',
        );
      }

      if (
        safe.status === 'Closed - reviewed' &&
        !String(safe.reviewNote || '').trim()
      ) {
        throw new BadRequestException(
          'A review note is required before closing',
        );
      }

      const before = {
        status: investigation.status,
        priority: investigation.priority,
        assignedTo: investigation.assignedTo,
        dueDate: investigation.dueDate,
      };

      const allowed: Record<string, any> = {};

      for (const key of [
        'priority',
        'status',
        'assignedTo',
        'evidenceReference',
        'resolutionNote',
      ] as const) {
        if (safe[key] !== undefined) {
          allowed[key] = safe[key];
        }
      }

      if (safe.dueDate !== undefined) {
        const due = new Date(safe.dueDate);
        if (!Number.isFinite(due.getTime())) {
          throw new BadRequestException('Invalid due date');
        }
        allowed.dueDate = due;
      }

      if (safe.status === 'Resolved') {
        allowed.resolvedBy = email;
        allowed.resolvedAt = new Date();
      }

      if (safe.status === 'Closed - reviewed') {
        allowed.reviewedBy = email;
        allowed.reviewedAt = new Date();
      }

      Object.assign(investigation, allowed);

      investigation.history = [
        ...(investigation.history || []),
        {
          at: new Date(),
          actor: email,
          action: 'UPDATED',
          before,
          changes: allowed,
          reviewNote: safe.reviewNote || '',
        },
      ];

      await investigation.save({ session });

      await this.audit.recordForTenant(
        {
          tenantId: context.organizationId,
          actorEmail: email,
        },
        'updated',
        'FinancialInvestigation',
        investigation.investigationId,
        `Updated investigation: ${investigation.title}`,
        {
          organizationId: context.organizationId,
          before,
          changes: allowed,
          reviewNote: safe.reviewNote || '',
        },
        session,
      );

      return investigation;
    });

    return item.toObject();
  }
}
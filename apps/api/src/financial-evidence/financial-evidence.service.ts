
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import { Model } from 'mongoose';
import {
  OrganizationContext,
} from '../organizations/organization-context';
import {
  organizationDocument,
  organizationFilter,
} from '../organizations/organization-scope';
import { FinancialAction } from '../financial-action-centre/financial-action.schema';
import { FinancialEvidence } from './financial-evidence.schema';
import { CreateEvidenceDto } from './create-evidence.dto';
import { ReviewEvidenceDto } from './review-evidence.dto';

@Injectable()
export class FinancialEvidenceService {
  constructor(
    @InjectModel(FinancialEvidence.name)
    private readonly evidence: Model<FinancialEvidence>,
    @InjectModel(FinancialAction.name)
    private readonly actions: Model<FinancialAction>,
  ) {}

  async list(
    context: OrganizationContext,
    requestedMonth?: string,
    status?: string,
  ) {
    const month =
      requestedMonth || new Date().toISOString().slice(0, 7);

    this.validateMonth(month);

    const filters: Record<string, unknown> = { month };

    if (status) {
      const allowed = [
        'Pending review',
        'Accepted',
        'Rejected',
        'Needs more information',
      ];

      if (!allowed.includes(status)) {
        throw new BadRequestException(
          'Invalid evidence review status',
        );
      }

      filters.reviewStatus = status;
    }

    return this.evidence
      .find(organizationFilter(context, filters))
      .sort({ reviewStatus: 1, createdAt: -1 })
      .limit(1000)
      .lean();
  }

  async create(
    context: OrganizationContext,
    dto: CreateEvidenceDto,
    actor: string,
  ) {
    this.validateMonth(dto.month);

    if (dto.sourceActionId) {
      const actionExists = await this.actions.exists(
        organizationFilter(context, {
          actionId: dto.sourceActionId,
        }),
      );

      if (!actionExists) {
        throw new BadRequestException(
          'sourceActionId must refer to an existing corrective action in this organisation',
        );
      }
    }

    const evidenceId = `EVD-${randomUUID()}`;

    const payload = organizationDocument(context, {
      month: dto.month,
      evidenceType: dto.evidenceType,
      title: dto.title.trim(),
      description: dto.description.trim(),
      reference: dto.reference.trim(),
      sourceActionId: dto.sourceActionId,
      evidenceId,
      reviewStatus: 'Pending review',
      history: [
        {
          at: new Date(),
          event: 'Evidence reference registered',
          status: 'Pending review',
          actor,
        },
      ],
    });

    const doc = new this.evidence(payload);
    await doc.save();

    return doc;
  }

  async review(
    context: OrganizationContext,
    evidenceId: string,
    dto: ReviewEvidenceDto,
    actor: string,
  ) {
    const doc = await this.evidence.findOne(
      organizationFilter(context, { evidenceId }),
    );

    if (!doc) {
      throw new NotFoundException('Evidence record not found');
    }

    const previous = doc.reviewStatus;
    const now = new Date();

    doc.reviewStatus = dto.reviewStatus;
    doc.reviewNote = dto.reviewNote.trim();
    doc.reviewedBy = actor;
    doc.reviewedAt = now;

    doc.history.push({
      at: now,
      event: 'Evidence reviewed',
      from: previous,
      to: dto.reviewStatus,
      note: dto.reviewNote.trim(),
      actor,
    });

    await doc.save();
    return doc;
  }

  private validateMonth(month: string): void {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new BadRequestException(
        'month must use YYYY-MM format',
      );
    }
  }
}

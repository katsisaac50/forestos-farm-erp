import { Injectable, Logger } from '@nestjs/common';
import { ClientSession, Types } from 'mongoose';
import { PostingService } from '../accounting/posting.service';
import { OrganizationContext, requireOrganizationContext } from '../organizations/organization-context';

@Injectable()
export class RegenerationGlService {
  private readonly logger = new Logger(RegenerationGlService.name);

  constructor(private readonly posting: PostingService) {}

  async postCostInTransaction(
    rawContext: OrganizationContext,
    cost: any,
    plan: any,
    session: ClientSession,
  ): Promise<Types.ObjectId | null> {
    const context = requireOrganizationContext(rawContext);
    const amount = Number(cost.amountUgx);

    if (!Number.isFinite(amount) || amount < 0) {
      throw new Error('Regeneration cost must be a finite, non-negative amount');
    }

    // Preserve zero-value operational records without creating zero-value journals.
    if (amount === 0) return null;

    const entry = await this.posting.postInTransaction(
      context,
      {
        date: new Date(cost.date),
        description: `Regeneration cost: ${cost.category} - ${plan?.planName ?? cost.planId}`,
        sourceType: 'RegenerationCost',
        sourceId: String(cost._id),
        createdBy: cost.createdBy || 'system',
        lines: [
          {
            accountCode: '1300',
            debit: amount,
            memo: `${cost.category}${cost.description ? ': ' + cost.description : ''}`,
          },
          {
            accountCode: '1000',
            credit: amount,
            memo: `Payment for ${cost.category}`,
          },
        ],
      },
      session,
    );

    this.logger.log(
      `Posted regeneration GL: ${cost.category} ${amount} UGX for ${plan?.planName ?? cost.planId}`,
    );

    return entry._id as Types.ObjectId;
  }
}
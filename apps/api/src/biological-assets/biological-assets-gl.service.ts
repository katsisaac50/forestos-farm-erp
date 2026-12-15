import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';
import { PostingService } from '../accounting/posting.service';
import { OrganizationContext, requireOrganizationContext } from '../organizations/organization-context';
import { organizationFilter } from '../organizations/organization-scope';
import { BiologicalAsset, BiologicalValuation } from './biological-assets.schema';

@Injectable()
export class BiologicalAssetsGlService {
  constructor(
    private readonly posting: PostingService,
    @InjectModel(BiologicalValuation.name)
    private readonly valuations: Model<BiologicalValuation>,
  ) {}

  /**
   * Posts initial cost-basis capitalisation.
   * Must share the caller's transaction.
   *
   * Existing accounting treatment preserved:
   * Dr 1300 Biological Assets
   * Cr 3000 Owner's Capital
   */
  async postCapitalisationInTransaction(
    context: OrganizationContext,
    asset: BiologicalAsset,
    actor: string,
    session: ClientSession,
  ): Promise<void> {
    const ctx = requireOrganizationContext(context);

    if (asset.costBasisUgx <= 0) return;

    await this.posting.postInTransaction(
      ctx,
      {
        date: new Date(asset.plantedDate),
        description: `Capitalise biological asset: ${asset.blockId}`,
        sourceType: 'BiologicalAssetCapitalisation',
        sourceId: String(asset._id),
        createdBy: actor,
        lines: [
          {
            accountCode: '1300',
            debit: asset.costBasisUgx,
            memo: `Cost basis for ${asset.blockId}`,
          },
          {
            accountCode: '3000',
            credit: asset.costBasisUgx,
            memo: 'Capitalised into biological asset',
          },
        ],
      },
      session,
    );
  }

  /**
   * Posts a biological asset revaluation and links the journal entry
   * to the valuation record inside the same transaction.
   */
  async postValuationInTransaction(
    context: OrganizationContext,
    valuation: BiologicalValuation,
    session: ClientSession,
  ): Promise<void> {
    const ctx = requireOrganizationContext(context);

    if (valuation.gainLossUgx === 0) return;

    const amount = Math.abs(valuation.gainLossUgx);

    const lines =
      valuation.gainLossUgx > 0
        ? [
            {
              accountCode: '1300',
              debit: amount,
              memo: `Revaluation gain: ${valuation.blockId}`,
            },
            {
              accountCode: '4030',
              credit: amount,
              memo: `Growth revaluation: ${valuation.blockId}`,
            },
          ]
        : [
            {
              accountCode: '6320',
              debit: amount,
              memo: `Revaluation loss: ${valuation.blockId}`,
            },
            {
              accountCode: '1300',
              credit: amount,
              memo: `Impairment: ${valuation.blockId}`,
            },
          ];

    const entry = await this.posting.postInTransaction(
      ctx,
      {
        date: new Date(valuation.valuationDate),
        description: `Biological asset revaluation: ${valuation.blockId}`,
        sourceType: 'BiologicalValuation',
        sourceId: String(valuation._id),
        createdBy: valuation.createdBy,
        lines,
      },
      session,
    );

    const update = await this.valuations.updateOne(
      organizationFilter(ctx, { _id: valuation._id }),
      { $set: { journalEntryId: entry._id } },
      { session },
    );

    if (update.matchedCount !== 1) {
      throw new NotFoundException(
        `Valuation ${String(valuation._id)} could not be linked to its journal entry`,
      );
    }
  }
}

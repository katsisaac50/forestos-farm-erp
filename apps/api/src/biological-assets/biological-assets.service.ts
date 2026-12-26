import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { BiologicalAsset, BiologicalValuation } from './biological-assets.schema';
import { BiologicalAssetsGlService } from './biological-assets-gl.service';
import { OrganizationContext, requireOrganizationContext } from '../organizations/organization-context';
import { organizationDocument, organizationFilter } from '../organizations/organization-scope';
import { UnitOfWork } from '../common/unit-of-work';
import { Plantation } from '../plantations/plantation.schema';

export type CreateAssetInput = {
  blockId: string;
  plantedDate: string;
  areaAcres: number;
  species: string;
  costBasisUgx: number;
  estimatedVolume: number;
  volumeUnit: string;
  fairValuePerUnitUgx: number;
};

export type CreateValuationInput = {
  blockId: string;
  valuationDate: string;
  estimatedVolume: number;
  fairValuePerUnitUgx: number;
  valuationMethod?: string;
  notes?: string;
};

@Injectable()
export class BiologicalAssetsService {
  constructor(
    @InjectModel(BiologicalAsset.name)
    private readonly assets: Model<BiologicalAsset>,
    @InjectModel(Plantation.name)
    private readonly plantations: Model<Plantation>,
    @InjectModel(BiologicalValuation.name)
    private readonly valuations: Model<BiologicalValuation>,
    private readonly gl: BiologicalAssetsGlService,
    private readonly unitOfWork: UnitOfWork,
  ) {}

  async list(rawContext: OrganizationContext): Promise<BiologicalAsset[]> {
    const context = requireOrganizationContext(rawContext);

    return this.assets
      .find(organizationFilter(context))
      .sort({ blockId: 1 })
      .lean();
  }

  async listValuations(
    rawContext: OrganizationContext,
    blockId?: string,
  ): Promise<BiologicalValuation[]> {
    const context = requireOrganizationContext(rawContext);
    const filter: Record<string, unknown> = {};

    if (blockId) filter.blockId = blockId;

    return this.valuations
      .find(organizationFilter(context, filter))
      .sort({ valuationDate: -1 })
      .limit(200)
      .lean();
  }

  async createAsset(
    rawContext: OrganizationContext,
    input: CreateAssetInput,
    actor: string,
  ): Promise<BiologicalAsset> {
    const context = requireOrganizationContext(rawContext);
    const fairValue = input.estimatedVolume * input.fairValuePerUnitUgx;
    const plantedDate = new Date(input.plantedDate);

    return this.unitOfWork.run(async (session) => {
      // The asset and every downstream accounting record share one transaction.
      const plantation = await this.plantations
        .findOne(organizationFilter(context, { blockId: input.blockId }))
        .session(session)
        .lean()
        .exec();

      if (!plantation) {
        throw new NotFoundException(
          `Plantation block "${input.blockId}" was not found in this organisation`,
        );
      }
      const [asset] = await this.assets.create(
        [
          organizationDocument(context, {
            blockId: input.blockId,
            plantedDate,
            areaAcres: input.areaAcres,
            species: input.species,
            costBasisUgx: input.costBasisUgx,
            fairValueUgx: fairValue,
            estimatedVolume: input.estimatedVolume,
            volumeUnit: input.volumeUnit,
            fairValuePerUnitUgx: input.fairValuePerUnitUgx,
            createdBy: actor,
          }),
        ],
        { session },
      );

      if (input.costBasisUgx > 0) {
        await this.gl.postCapitalisationInTransaction(
          context,
          asset.toObject() as BiologicalAsset,
          actor,
          session,
        );
      }

      if (fairValue > 0) {
        const [valuation] = await this.valuations.create(
          [
            organizationDocument(context, {
              blockId: input.blockId,
              valuationDate: plantedDate,
              previousFairValueUgx: 0,
              newFairValueUgx: fairValue,
              gainLossUgx: fairValue,
              estimatedVolume: input.estimatedVolume,
              volumeUnit: input.volumeUnit,
              fairValuePerUnitUgx: input.fairValuePerUnitUgx,
              valuationMethod: 'market',
              notes: 'Initial valuation on capitalisation',
              createdBy: actor,
            }),
          ],
          { session },
        );

        await this.gl.postValuationInTransaction(
          context,
          valuation.toObject() as BiologicalValuation,
          session,
        );

        const update = await this.assets.updateOne(
          organizationFilter(context, { _id: asset._id }),
          {
            $set: {
              lastValuationDate: plantedDate,
              lastValuationBy: actor,
            },
          },
          { session },
        );

        if (update.matchedCount !== 1) {
          throw new NotFoundException(
            `Biological asset for block ${input.blockId} was not found in this organisation`,
          );
        }
      }

      const result = await this.assets
        .findOne(organizationFilter(context, { _id: asset._id }))
        .session(session)
        .lean()
        .exec();

      if (!result) {
        throw new NotFoundException(
          `Created biological asset for block ${input.blockId} could not be retrieved`,
        );
      }

      return result as BiologicalAsset;
    });
  }

  async revalue(
    rawContext: OrganizationContext,
    input: CreateValuationInput,
    actor: string,
  ): Promise<BiologicalValuation> {
    const context = requireOrganizationContext(rawContext);
    const valuationDate = new Date(input.valuationDate);

    return this.unitOfWork.run(async (session) => {
      const asset = await this.assets
        .findOne(organizationFilter(context, { blockId: input.blockId }))
        .session(session)
        .exec();

      if (!asset) {
        throw new NotFoundException(
          `Biological asset for block ${input.blockId} not found`,
        );
      }

      const newFairValue =
        input.estimatedVolume * input.fairValuePerUnitUgx;

      const previousFairValue = asset.fairValueUgx;
      const gainLoss = newFairValue - previousFairValue;

      const [valuation] = await this.valuations.create(
        [
          organizationDocument(context, {
            blockId: input.blockId,
            valuationDate,
            previousFairValueUgx: previousFairValue,
            newFairValueUgx: newFairValue,
            gainLossUgx: gainLoss,
            estimatedVolume: input.estimatedVolume,
            volumeUnit: asset.volumeUnit,
            fairValuePerUnitUgx: input.fairValuePerUnitUgx,
            valuationMethod: input.valuationMethod ?? 'market',
            notes: input.notes,
            createdBy: actor,
          }),
        ],
        { session },
      );

      if (gainLoss !== 0) {
        await this.gl.postValuationInTransaction(
          context,
          valuation.toObject() as BiologicalValuation,
          session,
        );
      }

      // Optimistic concurrency protection: do not overwrite a newer valuation.
      const update = await this.assets.updateOne(
        organizationFilter(context, {
          _id: asset._id,
          fairValueUgx: previousFairValue,
        }),
        {
          $set: {
            fairValueUgx: newFairValue,
            estimatedVolume: input.estimatedVolume,
            fairValuePerUnitUgx: input.fairValuePerUnitUgx,
            lastValuationDate: valuationDate,
            lastValuationBy: actor,
          },
        },
        { session },
      );

      if (update.matchedCount !== 1) {
        throw new ConflictException(
          `Biological asset ${input.blockId} changed during revaluation. Retry using the latest asset value.`,
        );
      }

      const result = await this.valuations
        .findOne(organizationFilter(context, { _id: valuation._id }))
        .session(session)
        .lean()
        .exec();

      if (!result) {
        throw new NotFoundException(
          `Valuation record for block ${input.blockId} could not be retrieved`,
        );
      }

      return result as BiologicalValuation;
    });
  }
}

import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Organization, OrganizationDocument } from '../../organizations/organization.schema';
import { ReferenceSequence } from './reference-sequence.schema';

export type ReferenceDocumentType =
  | 'workforce-worker'
  | 'workforce-task'
  | 'workforce-labour-entry';

@Injectable()
export class ReferenceNumberService {
  constructor(
    @InjectModel(ReferenceSequence.name)
    private readonly sequences: Model<ReferenceSequence>,
    @InjectModel(Organization.name)
    private readonly organizations: Model<OrganizationDocument>,
  ) {}

  /**
   * Allocate a tenant-scoped, year-based reference using an atomic MongoDB
   * increment. Organization slugs are globally unique, so the displayed code
   * is distinguishable across tenants as well as unique within its collection.
   */
  async next(
    organizationId: string,
    documentType: ReferenceDocumentType,
    prefix: 'WRK' | 'WFT' | 'LAB',
  ): Promise<string> {
    const organization = await this.organizations
      .findById(organizationId)
      .select({ slug: 1 })
      .lean();

    if (!organization?.slug) {
      throw new NotFoundException('Organization not found while generating a reference.');
    }

    const year = new Date().getUTCFullYear();
    const filter = { organizationId, documentType, year };
    const insert = {
      organizationId,
      documentType,
      year,
      lastNumber: 0,
    };

    // Initialise the counter. If concurrent first requests race on the unique
    // index, the losing request reconciles against the row created by the winner.
    try {
      await this.sequences.updateOne(
        filter,
        { $setOnInsert: insert },
        { upsert: true },
      );
    } catch (error: any) {
      if (error?.code !== 11000) throw error;

      const reconciliation = await this.sequences.updateOne(
        filter,
        { $setOnInsert: insert },
        { upsert: false },
      );

      if (reconciliation.matchedCount !== 1) {
        throw new ServiceUnavailableException(
          'Reference sequence initialisation conflicted. Please retry.',
        );
      }
    }

    const sequence = await this.sequences
      .findOneAndUpdate(filter, { $inc: { lastNumber: 1 } }, { new: true, upsert: false })
      .lean();

    if (!sequence || !Number.isSafeInteger(sequence.lastNumber) || sequence.lastNumber < 1) {
      throw new ServiceUnavailableException('Unable to allocate a valid reference number.');
    }

    const organizationCode = String(organization.slug).toUpperCase();
    return `${prefix}-${organizationCode}-${year}-${String(sequence.lastNumber).padStart(6, '0')}`;
  }
}

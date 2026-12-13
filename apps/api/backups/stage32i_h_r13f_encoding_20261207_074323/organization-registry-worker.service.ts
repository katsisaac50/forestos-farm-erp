import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Organization } from './organization.schema';

export interface ActiveOrganizationPageOptions {
  afterId?: string | null;
  limit?: number;
}

export interface ActiveOrganizationPage {
  organizationIds: string[];
  nextCursor: string | null;
  hasMore: boolean;
}

@Injectable()
export class OrganizationRegistryWorkerService {
  private static readonly DEFAULT_LIMIT = 200;
  private static readonly MAX_LIMIT = 500;

  constructor(
    @InjectModel(Organization.name)
    private readonly organizations: Model<Organization>,
  ) {}

  /**
   * Internal worker-only enumeration.
   *
   * Returns active organization IDs only. It deliberately does not expose
   * organization names, user-facing registry data, or an HTTP endpoint.
   *
   * Uses the built-in _id index for stable keyset pagination.
   */
  async listActiveOrganizationIds(
    options: ActiveOrganizationPageOptions = {},
  ): Promise<ActiveOrganizationPage> {
    const requestedLimit =
      options.limit ?? OrganizationRegistryWorkerService.DEFAULT_LIMIT;

    if (
      !Number.isInteger(requestedLimit) ||
      requestedLimit < 1 ||
      requestedLimit > OrganizationRegistryWorkerService.MAX_LIMIT
    ) {
      throw new BadRequestException(
        `limit must be an integer between 1 and ${OrganizationRegistryWorkerService.MAX_LIMIT}.`,
      );
    }

    let cursor: Types.ObjectId | undefined;

    if (options.afterId !== undefined && options.afterId !== null) {
      if (!/^[a-fA-F0-9]{24}$/.test(options.afterId)) {
        throw new BadRequestException('afterId must be a valid ObjectId.');
      }

      cursor = new Types.ObjectId(options.afterId);
    }

    const filter: Record<string, unknown> = {
      status: 'active',
    };

    if (cursor) {
      filter._id = { $gt: cursor };
    }

    const rows = await this.organizations
      .find(filter)
      .select({ _id: 1 })
      .sort({ _id: 1 })
      .limit(requestedLimit + 1)
      .lean();

    const hasMore = rows.length > requestedLimit;
    const page = hasMore ? rows.slice(0, requestedLimit) : rows;

    return {
      organizationIds: page.map((row) => String(row._id)),
      nextCursor:
        hasMore && page.length > 0
          ? String(page[page.length - 1]._id)
          : null,
      hasMore,
    };
  }
}

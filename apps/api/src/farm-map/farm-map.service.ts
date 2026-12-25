import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CreateFarmMapFeatureDto, RestoreFarmMapBoundaryDto, UpdateFarmMapBoundaryDto } from './dto';
import { FarmMapFeature, FarmMapFeatureDocument } from './farm-map.schema';
import { Plantation } from '../plantations/plantation.schema';
import { AuditService } from '../audit/audit.service';
import { OrganizationContext, hasOrganizationRole, requireOrganizationContext } from '../organizations/organization-context';
import { organizationFilter } from '../organizations/organization-scope';

const MAP_WRITE_ROLES = ['owner', 'admin', 'manager', 'field_worker'];
const BLOCK_WRITE_ROLES = ['owner', 'admin', 'manager'];
const ARCHIVE_ROLES = ['owner', 'admin', 'manager'];

@Injectable()
export class FarmMapService {
  constructor(
    @InjectModel(FarmMapFeature.name)
    private readonly model: Model<FarmMapFeatureDocument>,
    @InjectModel(Plantation.name)
    private readonly plantations: Model<Plantation>,
    private readonly audit: AuditService,
  ) {}

  private assertRole(context: OrganizationContext, allowed: string[], message: string) {
    if (!hasOrganizationRole(context, allowed)) throw new ForbiddenException(message);
  }

  private validateGeometry(dto: CreateFarmMapFeatureDto) {
    const geometry: any = dto.geometry;
    if (!geometry || geometry.type !== dto.geometryType || !['Point', 'Polygon'].includes(geometry.type)) {
      throw new BadRequestException('Geometry type must match geometryType.');
    }

    const validPair = (point: any) =>
      Array.isArray(point) &&
      point.length === 2 &&
      typeof point[0] === 'number' &&
      Number.isFinite(point[0]) &&
      point[0] >= -180 &&
      point[0] <= 180 &&
      typeof point[1] === 'number' &&
      Number.isFinite(point[1]) &&
      point[1] >= -90 &&
      point[1] <= 90;

    if (geometry.type === 'Point') {
      if (!validPair(geometry.coordinates)) {
        throw new BadRequestException('Point coordinates must be [longitude, latitude] within valid ranges.');
      }
      return;
    }

    const coordinates = geometry.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length !== 1 || !Array.isArray(coordinates[0])) {
      throw new BadRequestException('Polygon must contain one exterior ring.');
    }

    const ring = coordinates[0];
    if (ring.length < 4 || ring.length > 501 || !ring.every(validPair)) {
      throw new BadRequestException('Polygon ring needs 3 to 500 valid vertices plus a closing coordinate.');
    }

    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      throw new BadRequestException('Polygon ring must repeat its first coordinate at the end.');
    }

    const unique = new Set(ring.slice(0, -1).map((point: number[]) => point.join(',')));
    if (unique.size < 3) throw new BadRequestException('Polygon needs at least 3 unique vertices.');

    let twiceArea = 0;
    for (let index = 0; index < ring.length - 1; index += 1) {
      const current = ring[index];
      const next = ring[index + 1];
      twiceArea += current[0] * next[1] - next[0] * current[1];
    }
    if (Math.abs(twiceArea) < 1e-12) {
      throw new BadRequestException('Polygon has no measurable enclosed area.');
    }
  }

  async list(rawContext: OrganizationContext, includeArchived = false) {
    const context = requireOrganizationContext(rawContext);
    const status = includeArchived ? { $in: ['active', 'archived'] } : 'active';

    return this.model
      .find(organizationFilter(context, { status }))
      .populate({ path: 'plantationId', select: 'blockId location areaAcres' })
      .sort({ createdAt: -1 })
      .limit(2000)
      .lean();
  }

  async create(dto: CreateFarmMapFeatureDto, rawContext: OrganizationContext, actorEmail?: string) {
    const context = requireOrganizationContext(rawContext);
    this.assertRole(context, MAP_WRITE_ROLES, 'Your organisation role does not permit map feature creation.');
    this.validateGeometry(dto);

    if (dto.featureType === 'block' && dto.geometryType !== 'Polygon') {
      throw new BadRequestException('Farm block boundaries must use Polygon geometry.');
    }
    if (dto.featureType !== 'block' && dto.geometryType !== 'Point') {
      throw new BadRequestException('Non-block map features must use Point geometry.');
    }

    let plantationId: Types.ObjectId | undefined;
    let blockCode: string | undefined;
    if (dto.featureType === 'block') {
      this.assertRole(context, BLOCK_WRITE_ROLES, 'Only organisation owners, admins or managers may register block boundaries.');
      if (!dto.plantationId || !Types.ObjectId.isValid(dto.plantationId)) {
        throw new BadRequestException('Select a valid Plantation Register block before saving its boundary.');
      }

      const plantation = await this.plantations
        .findOne(organizationFilter(context, { _id: new Types.ObjectId(dto.plantationId) }))
        .select('_id blockId')
        .lean();

      if (!plantation) throw new NotFoundException('The selected plantation block was not found in this organisation.');
      plantationId = new Types.ObjectId(String(plantation._id));
      blockCode = String(plantation.blockId);
    } else if (dto.plantationId) {
      throw new BadRequestException('Only block boundary features can be linked to a Plantation Register record.');
    }

    const payload = {
      featureType: dto.featureType,
      geometryType: dto.geometryType,
      geometry: dto.geometry,
      label: dto.label.trim(),
      plantationId,
      blockCode,
      areaAcres: dto.areaAcres,
      notes: dto.notes?.trim() || undefined,
      source: dto.source,
      organizationId: context.organizationId,
      createdBy: context.userId,
      status: 'active' as const,
    };

    let row: any;
    try {
      row = await this.model.create(payload);
    } catch (error: any) {
      if (error?.code === 11000) {
        throw new ConflictException('This plantation block already has an active primary map boundary.');
      }
      throw error;
    }

    if (actorEmail) {
      await this.audit.recordForTenant(
        { tenantId: context.organizationId, actorEmail },
        'created',
        'farm_map_feature',
        String(row._id),
        `Created ${dto.featureType} map feature ${row.label}`,
        {
          organizationId: context.organizationId,
          plantationId: plantationId ? String(plantationId) : undefined,
          blockCode,
        },
      );
    }

    return this.model.findOne(organizationFilter(context, { _id: row._id }))
      .populate({ path: 'plantationId', select: 'blockId location areaAcres' })
      .lean();
  }


  async updateBoundary(
    id: string,
    dto: UpdateFarmMapBoundaryDto,
    rawContext: OrganizationContext,
    actorEmail?: string,
  ) {
    const context = requireOrganizationContext(rawContext);
    this.assertRole(context, BLOCK_WRITE_ROLES, 'Only organisation owners, admins or managers may edit plantation boundaries.');
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid map feature ID.');
    if (!dto.reason?.trim()) throw new BadRequestException('Provide a reason for changing this boundary.');

    this.validateGeometry({ geometryType: 'Polygon', geometry: dto.geometry } as any);
    if (dto.geometry?.type !== 'Polygon') {
      throw new BadRequestException('Plantation boundaries must remain Polygon geometry.');
    }

    const filter = organizationFilter(context, {
      _id: new Types.ObjectId(id),
      featureType: 'block',
      geometryType: 'Polygon',
      status: 'active',
    });
    const current: any = await this.model.findOne(filter).lean();
    if (!current) throw new NotFoundException('Active plantation boundary not found in this organisation.');

    const currentRevision = Number(current.revision || 1);
    if (dto.expectedRevision !== currentRevision) {
      throw new ConflictException('This boundary changed after you opened it. Reload the latest version before editing.');
    }

    const now = new Date();
    const previous = {
      revision: currentRevision,
      geometry: current.geometry,
      areaAcres: current.areaAcres,
      notes: current.notes,
      changedBy: context.userId,
      changedAt: now,
      reason: dto.reason.trim(),
    };

    const update: any = {
      $set: {
        revision: currentRevision + 1,
        geometry: dto.geometry,
        ...(dto.areaAcres !== undefined ? { areaAcres: dto.areaAcres } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes.trim() || undefined } : {}),
        ...(dto.completeBoundary !== undefined ? { coverageStatus: dto.completeBoundary ? 'complete' : 'partial' } : {}),
      },
      $push: { boundaryHistory: previous },

    };

    const updated: any = await this.model.findOneAndUpdate(
      { ...filter, ...(current.revision === undefined ? { revision: { $exists: false } } : { revision: currentRevision }) },
      update,
      { new: true, runValidators: true },
    ).lean();

    if (!updated) {
      throw new ConflictException('This boundary was changed by another user. Reload it before trying again.');
    }

    if (actorEmail) {
      await this.audit.recordForTenant(
        { tenantId: context.organizationId, actorEmail },
        'updated',
        'farm_map_feature',
        String(updated._id),
        `Updated plantation boundary ${updated.blockCode || updated.label} to revision ${updated.revision}`,
        {
          organizationId: context.organizationId,
          plantationId: updated.plantationId ? String(updated.plantationId) : undefined,
          blockCode: updated.blockCode,
          previousRevision: currentRevision,
          newRevision: updated.revision,
          previousAreaAcres: current.areaAcres,
          newAreaAcres: updated.areaAcres,
          reason: dto.reason.trim(),
        },
      );
    }

    return this.model.findOne(organizationFilter(context, { _id: updated._id }))
      .populate({ path: 'plantationId', select: 'blockId location areaAcres' })
      .lean();
  }


  async restoreBoundary(
  id: string,
  revision: number,
  dto: RestoreFarmMapBoundaryDto,
  rawContext: OrganizationContext,
  actorEmail?: string,
) {
  const context = requireOrganizationContext(rawContext);

  this.assertRole(
    context,
    BLOCK_WRITE_ROLES,
    'Only organisation owners, admins or managers may restore plantation boundaries.',
  );

  if (!Types.ObjectId.isValid(id)) {
    throw new BadRequestException('Invalid map feature ID.');
  }

  if (!Number.isInteger(revision) || revision < 1) {
    throw new BadRequestException('Invalid boundary revision.');
  }

  // Validate restore reason before accessing it.
  const restoreReason =
    typeof dto?.reason === 'string' ? dto.reason.trim() : '';

  if (!restoreReason) {
    throw new BadRequestException(
      'Provide a reason for restoring this boundary revision.',
    );
  }

  if (
    !dto ||
    !Number.isInteger(Number(dto.expectedRevision)) ||
    Number(dto.expectedRevision) < 1
  ) {
    throw new BadRequestException(
      'A valid expected boundary revision is required.',
    );
  }

  const feature: any = await this.model
    .findOne(
      organizationFilter(context, {
        _id: new Types.ObjectId(id),
        featureType: 'block',
        status: 'active',
      }),
    )
    .lean();

  if (!feature) {
    throw new NotFoundException(
      'Active plantation boundary not found in this organisation.',
    );
  }

  const historic = (feature.boundaryHistory || []).find(
    (item: any) => Number(item.revision) === revision,
  );

  if (!historic) {
    throw new NotFoundException(
      'The requested boundary revision is not available.',
    );
  }

  if (!historic.geometry) {
    throw new BadRequestException(
      'The selected historical revision has no stored geometry.',
    );
  }

  // Restore through the normal update workflow.
  // This preserves the current version in history and creates a new revision.
  return this.updateBoundary(
    id,
    {
      geometry: historic.geometry,
      areaAcres: historic.areaAcres,
      notes: typeof historic.notes === 'string'
      ? historic.notes
      : undefined,
      reason: `Restore revision ${revision}: ${restoreReason}`,
      expectedRevision: Number(dto.expectedRevision),
      completeBoundary: feature.coverageStatus === 'complete',
    } as UpdateFarmMapBoundaryDto,
    context,
    actorEmail,
  );
}

  async archive(id: string, rawContext: OrganizationContext, actorEmail?: string) {
    const context = requireOrganizationContext(rawContext);
    this.assertRole(context, ARCHIVE_ROLES, 'Your organisation role does not permit archiving map features.');
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid map feature ID.');

    const feature: any = await this.model.findOneAndUpdate(
      organizationFilter(context, { _id: new Types.ObjectId(id), status: 'active' }),
      { $set: { status: 'archived' } },
      { new: true, runValidators: true },
    ).lean();

    if (!feature) throw new NotFoundException('Active map feature not found in this organisation.');

    if (actorEmail) {
      await this.audit.recordForTenant(
        { tenantId: context.organizationId, actorEmail },
        'archived',
        'farm_map_feature',
        String(feature._id),
        `Archived map feature ${feature.label}`,
        {
          organizationId: context.organizationId,
          plantationId: feature.plantationId ? String(feature.plantationId) : undefined,
          blockCode: feature.blockCode,
        },
      );
    }

    return feature;
  }
}

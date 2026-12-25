import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { FarmMapService } from './farm-map.service';

const ORG_A = 'org-a';
const USER_A = 'user-a';
const PLANTATION_ID = '507f1f77bcf86cd799439011';
const FEATURE_ID = '507f1f77bcf86cd799439012';

const ownerContext = {
  organizationId: ORG_A,
  userId: USER_A,
  roles: ['owner'],
};

const polygon = {
  type: 'Polygon',
  coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
};

const blockDto = (overrides: Record<string, unknown> = {}) => ({
  featureType: 'block',
  geometryType: 'Polygon',
  geometry: polygon,
  plantationId: PLANTATION_ID,
  label: '  North Block  ',
  areaAcres: 4.25,
  source: 'gps',
  ...overrides,
}) as any;

function chain<T>(value: T) {
  const query: any = {
    select: jest.fn(() => query),
    populate: jest.fn(() => query),
    sort: jest.fn(() => query),
    limit: jest.fn(() => query),
    lean: jest.fn().mockResolvedValue(value),
  };
  return query;
}

describe('FarmMapService', () => {
  let service: FarmMapService;
  let mapModel: any;
  let plantationModel: any;
  let audit: any;

  beforeEach(() => {
    mapModel = {
      find: jest.fn(),
      findOne: jest.fn(),
      findOneAndUpdate: jest.fn(),
      create: jest.fn(),
    };
    plantationModel = { findOne: jest.fn() };
    audit = { recordForTenant: jest.fn().mockResolvedValue(undefined) };
    service = new FarmMapService(mapModel, plantationModel, audit);
  });

  it('fails closed when list is called without an organisation context', async () => {
    await expect(service.list(undefined as any)).rejects.toThrow(
      'An active organization context is required',
    );
    expect(mapModel.find).not.toHaveBeenCalled();
  });

  it('lists only active records belonging to the authenticated organisation', async () => {
    const query = chain([]);
    mapModel.find.mockReturnValue(query);

    await service.list(ownerContext as any);

    expect(mapModel.find).toHaveBeenCalledWith({
      status: 'active',
      organizationId: ORG_A,
    });
    expect(query.populate).toHaveBeenCalledWith({
      path: 'plantationId',
      select: 'blockId location areaAcres',
    });
  });

  it('rejects malformed polygon geometry before writing any record', async () => {
    const invalidPolygon = {
      type: 'Polygon',
      coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]],
    };

    await expect(
      service.create(blockDto({ geometry: invalidPolygon }), ownerContext as any, 'owner@example.test'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(plantationModel.findOne).not.toHaveBeenCalled();
    expect(mapModel.create).not.toHaveBeenCalled();
  });

  it('does not allow field workers to register primary plantation boundaries', async () => {
    const fieldWorkerContext = { ...ownerContext, roles: ['field_worker'] };

    await expect(
      service.create(blockDto(), fieldWorkerContext as any, 'worker@example.test'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(plantationModel.findOne).not.toHaveBeenCalled();
    expect(mapModel.create).not.toHaveBeenCalled();
  });

  it('looks up the selected plantation inside the active organisation only', async () => {
    const plantationQuery = chain(null);
    plantationModel.findOne.mockReturnValue(plantationQuery);

    await expect(
      service.create(blockDto(), ownerContext as any, 'owner@example.test'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(plantationModel.findOne).toHaveBeenCalledWith({
      _id: new Types.ObjectId(PLANTATION_ID),
      organizationId: ORG_A,
    });
    expect(mapModel.create).not.toHaveBeenCalled();
  });

  it('derives blockCode from the canonical Plantation Register blockId and keeps mapped acreage separate', async () => {
    const plantation = { _id: PLANTATION_ID, blockId: 'MAS-BLK-007' };
    plantationModel.findOne.mockReturnValue(chain(plantation));
    mapModel.create.mockResolvedValue({
      _id: FEATURE_ID,
      label: 'North Block',
      areaAcres: 4.25,
    });
    mapModel.findOne.mockReturnValue(chain({
      _id: FEATURE_ID,
      blockCode: 'MAS-BLK-007',
      areaAcres: 4.25,
      plantationId: plantation,
    }));

    await service.create(blockDto(), ownerContext as any, 'owner@example.test');

    const savedPayload = mapModel.create.mock.calls[0][0];
    expect(savedPayload).toEqual(expect.objectContaining({
      organizationId: ORG_A,
      createdBy: USER_A,
      plantationId: new Types.ObjectId(PLANTATION_ID),
      blockCode: 'MAS-BLK-007',
      areaAcres: 4.25,
      label: 'North Block',
    }));
    expect(String(savedPayload.plantationId)).toBe(PLANTATION_ID);
    expect(plantationModel.findOne).toHaveBeenCalledTimes(1);
    expect(plantationModel.updateOne).toBeUndefined();
    expect(plantationModel.findOneAndUpdate).toBeUndefined();
    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: ORG_A, actorEmail: 'owner@example.test' },
      'created',
      'farm_map_feature',
      FEATURE_ID,
      'Created block map feature North Block',
      expect.objectContaining({
        organizationId: ORG_A,
        plantationId: PLANTATION_ID,
        blockCode: 'MAS-BLK-007',
      }),
    );
  });

  it('converts a duplicate active boundary index violation into a conflict response', async () => {
    const plantation = { _id: PLANTATION_ID, blockId: 'MAS-BLK-007' };
    plantationModel.findOne.mockReturnValue(chain(plantation));
    mapModel.create.mockRejectedValue({ code: 11000 });

    await expect(
      service.create(blockDto(), ownerContext as any, 'owner@example.test'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(audit.recordForTenant).not.toHaveBeenCalled();
    expect(mapModel.findOne).not.toHaveBeenCalled();
  });

  it('archives only an active map feature in the current organisation and records the audit event', async () => {
    const feature = {
      _id: FEATURE_ID,
      label: 'North Block',
      plantationId: PLANTATION_ID,
      blockCode: 'MAS-BLK-007',
      status: 'archived',
    };
    const query = chain(feature);
    mapModel.findOneAndUpdate.mockReturnValue(query);

    await service.archive(FEATURE_ID, ownerContext as any, 'owner@example.test');

    expect(mapModel.findOneAndUpdate).toHaveBeenCalledWith(
      {
        _id: new Types.ObjectId(FEATURE_ID),
        status: 'active',
        organizationId: ORG_A,
      },
      { $set: { status: 'archived' } },
      { new: true, runValidators: true },
    );
    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: ORG_A, actorEmail: 'owner@example.test' },
      'archived',
      'farm_map_feature',
      FEATURE_ID,
      'Archived map feature North Block',
      expect.objectContaining({
        organizationId: ORG_A,
        plantationId: PLANTATION_ID,
        blockCode: 'MAS-BLK-007',
      }),
    );
  });

  it('prevents viewers from archiving map features', async () => {
    const viewerContext = { ...ownerContext, roles: ['viewer'] };

    await expect(
      service.archive(FEATURE_ID, viewerContext as any, 'viewer@example.test'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(mapModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });
});

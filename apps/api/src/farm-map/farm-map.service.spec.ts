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

  it('updates a boundary only within the tenant, preserves the prior geometry and increments its revision', async () => {
    const current = {
      _id: FEATURE_ID,
      featureType: 'block',
      geometryType: 'Polygon',
      geometry: polygon,
      label: 'North Block',
      blockCode: 'MAS-BLK-007',
      plantationId: PLANTATION_ID,
      organizationId: ORG_A,
      status: 'active',
      revision: 1,
      areaAcres: 4.25,
      coverageStatus: 'partial',
    };
    const nextGeometry = {
      type: 'Polygon',
      coordinates: [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]],
    };
    const updated = { ...current, geometry: nextGeometry, revision: 2, areaAcres: 8.5 };
    mapModel.findOne.mockReturnValueOnce(chain(current)).mockReturnValueOnce(chain(updated));
    mapModel.findOneAndUpdate.mockReturnValue(chain(updated));

    await service.updateBoundary(FEATURE_ID, {
      geometry: nextGeometry,
      areaAcres: 8.5,
      reason: 'Corrected after field verification',
      expectedRevision: 1,
      completeBoundary: false,
    } as any, ownerContext as any, 'owner@example.test');

    expect(mapModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG_A, _id: new Types.ObjectId(FEATURE_ID), revision: 1 }),
      expect.objectContaining({
        $set: expect.objectContaining({ geometry: nextGeometry, revision: 2, areaAcres: 8.5 }),
        $push: { boundaryHistory: expect.objectContaining({
          revision: 1,
          geometry: polygon,
          areaAcres: 4.25,
          reason: 'Corrected after field verification',
        }) },
      }),
      { new: true, runValidators: true },
    );
    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: ORG_A, actorEmail: 'owner@example.test' },
      'updated',
      'farm_map_feature',
      FEATURE_ID,
      expect.stringContaining('revision 2'),
      expect.objectContaining({ previousRevision: 1, newRevision: 2, reason: 'Corrected after field verification' }),
    );
  });

  it('rejects stale boundary revisions without writing', async () => {
    mapModel.findOne.mockReturnValue(chain({
      _id: FEATURE_ID,
      featureType: 'block',
      geometryType: 'Polygon',
      geometry: polygon,
      status: 'active',
      revision: 3,
    }));

    await expect(service.updateBoundary(FEATURE_ID, {
      geometry: polygon,
      reason: 'stale edit',
      expectedRevision: 2,
    } as any, ownerContext as any)).rejects.toBeInstanceOf(ConflictException);

    expect(mapModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('does not allow a viewer to edit plantation boundaries', async () => {
    const viewerContext = { ...ownerContext, roles: ['viewer'] };
    await expect(service.updateBoundary(FEATURE_ID, {
      geometry: polygon,
      reason: 'not allowed',
      expectedRevision: 1,
    } as any, viewerContext as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(mapModel.findOne).not.toHaveBeenCalled();
  });

  it('rejects boundary restoration when reason is null', async () => {
  await expect(
    service.restoreBoundary(
      FEATURE_ID,
      1,
      {
        reason: null,
        expectedRevision: 2,
      } as any,
      ownerContext as any,
      'test@example.com',
    ),
  ).rejects.toThrow(
    'Provide a reason for restoring this boundary revision.',
  );

  expect(mapModel.findOne).not.toHaveBeenCalled();
  expect(mapModel.findOneAndUpdate).not.toHaveBeenCalled();
  expect(audit.recordForTenant).not.toHaveBeenCalled();
});
it('restores historical boundaries safely when historical notes are null', async () => {
  const historical = {
    revision: 1,
    geometry: polygon,
    areaAcres: 4.25,
    notes: null,
  };

  const current = {
    _id: FEATURE_ID,
    featureType: 'block',
    geometryType: 'Polygon',
    geometry: polygon,
    status: 'active',
    revision: 2,
    coverageStatus: 'partial',
    boundaryHistory: [historical],
  };

  mapModel.findOne.mockReturnValue(chain(current));

  const updateSpy = jest
    .spyOn(service, 'updateBoundary')
    .mockResolvedValue({} as any);

  await service.restoreBoundary(
    FEATURE_ID,
    1,
    {
      reason: 'Restore verified earlier boundary',
      expectedRevision: 2,
    } as any,
    ownerContext as any,
    'owner@example.test',
  );

  expect(updateSpy).toHaveBeenCalledWith(
    FEATURE_ID,
    expect.objectContaining({
      geometry: polygon,
      areaAcres: 4.25,
      notes: undefined,
      reason: 'Restore revision 1: Restore verified earlier boundary',
      expectedRevision: 2,
    }),
    ownerContext,
    'owner@example.test',
  );
});
});

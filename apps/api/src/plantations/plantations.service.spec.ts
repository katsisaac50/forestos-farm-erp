
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';

import { PlantationsService } from './plantations.service';
import { OrganizationContext } from '../organizations/organization-context';

describe('PlantationsService.update', () => {
  let service: PlantationsService;
  let model: any;
  let audit: any;

  const organizationId = new Types.ObjectId().toHexString();
  const plantationId = new Types.ObjectId().toHexString();

  const context = {
    organizationId,
    userId: 'plantation-test-user',
    roles: ['owner'],
  } as OrganizationContext;

  const actorEmail = 'plantation-test@example.com';

  const existing = {
    _id: plantationId,
    organizationId,
    blockId: 'BLK-001',
    location: 'North Ridge',
    areaAcres: 12.5,
  };

  const updated = {
    ...existing,
    location: 'South Ridge',
    areaAcres: 13,
  };

  let findOneQuery: any;
  let updateQuery: any;

  beforeEach(() => {
    findOneQuery = {
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue({ ...existing }),
    };

    updateQuery = {
      lean: jest.fn().mockResolvedValue({ ...updated }),
    };

    model = {
      findOne: jest.fn().mockReturnValue(findOneQuery),
      findOneAndUpdate: jest.fn().mockReturnValue(updateQuery),
    };

    audit = {
      recordForTenant: jest.fn().mockResolvedValue(undefined),
    };

    service = new PlantationsService(
      model,
      audit,
      {} as any,
    );
  });

  it('updates ordinary plantation fields successfully', async () => {
    const result = await service.update(
      plantationId,
      {
        location: 'South Ridge',
        areaAcres: 13,
      },
      context,
    );

    expect(result.location).toBe('South Ridge');
    expect(model.findOne).toHaveBeenCalledTimes(1);
    expect(model.findOneAndUpdate).toHaveBeenCalledTimes(1);

    const updatePayload = model.findOneAndUpdate.mock.calls[0][1];

    expect(updatePayload).toEqual({
      location: 'South Ridge',
      areaAcres: 13,
    });
  });

  it('rejects attempts to change the canonical block ID', async () => {
    await expect(
      service.update(
        plantationId,
        { blockId: 'BLK-004' },
        context,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('allows the existing block ID to be supplied without changing it', async () => {
    await service.update(
      plantationId,
      {
        blockId: 'BLK-001',
        location: 'South Ridge',
      },
      context,
    );

    const updatePayload = model.findOneAndUpdate.mock.calls[0][1];

    expect(updatePayload).toEqual({
      location: 'South Ridge',
    });
  });

  it('does not update a plantation that is not visible in the organization', async () => {
    findOneQuery.lean.mockResolvedValue(null);

    await expect(
      service.update(
        plantationId,
        { location: 'Unauthorized location' },
        context,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects invalid plantation IDs', async () => {
    await expect(
      service.update(
        'invalid-id',
        { location: 'South Ridge' },
        context,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(model.findOne).not.toHaveBeenCalled();
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('detects a concurrent change before updating', async () => {
    updateQuery.lean.mockResolvedValue(null);

    await expect(
      service.update(
        plantationId,
        { location: 'South Ridge' },
        context,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('records the tenant and changed fields in the audit event', async () => {
    await service.update(
      plantationId,
      {
        location: 'South Ridge',
        areaAcres: 13,
      },
      context,
      actorEmail,
    );

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      {
        tenantId: organizationId,
        actorEmail,
      },
      'updated',
      'plantation',
      plantationId,
      'Updated plantation block BLK-001',
      {
        organizationId,
        fields: ['location', 'areaAcres'],
      },
    );
  });

  it('does not allow organization or creator fields to be changed', async () => {
    await service.update(
      plantationId,
      {
        location: 'South Ridge',
        organizationId: 'another-organization',
        createdBy: 'another-user',
      } as any,
      context,
    );

    const updatePayload = model.findOneAndUpdate.mock.calls[0][1];

    expect(updatePayload).toEqual({
      location: 'South Ridge',
    });
  });

    it('rejects updates that contain no editable fields', async () => {
    await expect(
      service.update(
        plantationId,
        { blockId: 'BLK-001' },
        context,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

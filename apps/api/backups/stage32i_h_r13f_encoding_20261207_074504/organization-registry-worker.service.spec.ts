import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import { OrganizationRegistryWorkerService } from './organization-registry-worker.service';

describe('OrganizationRegistryWorkerService', () => {
  let model: any;
  let service: OrganizationRegistryWorkerService;
  let query: any;

  const idA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const idB = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const idC = 'cccccccccccccccccccccccc';

  function mockRows(rows: any[]) {
    query = {
      select: jest.fn().mockReturnThis(),
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(rows),
    };

    model.find.mockReturnValue(query);
  }

  beforeEach(() => {
    model = {
      find: jest.fn(),
    };

    service = new OrganizationRegistryWorkerService(model);
  });

  it('uses a bounded default page and returns active organization IDs only', async () => {
    mockRows([
      { _id: new Types.ObjectId(idA), name: 'Private name A' },
      { _id: new Types.ObjectId(idB), name: 'Private name B' },
    ]);

    const result = await service.listActiveOrganizationIds();

    expect(model.find).toHaveBeenCalledWith({ status: 'active' });
    expect(query.select).toHaveBeenCalledWith({ _id: 1 });
    expect(query.sort).toHaveBeenCalledWith({ _id: 1 });
    expect(query.limit).toHaveBeenCalledWith(201);

    expect(result).toEqual({
      organizationIds: [idA, idB],
      nextCursor: null,
      hasMore: false,
    });

    expect(result).not.toHaveProperty('organizations');
    expect(JSON.stringify(result)).not.toContain('Private name');
  });

  it('uses the supplied cursor and returns a continuation cursor when another page exists', async () => {
    mockRows([
      { _id: new Types.ObjectId(idB) },
      { _id: new Types.ObjectId(idC) },
    ]);

    const result = await service.listActiveOrganizationIds({
      afterId: idA,
      limit: 1,
    });

    expect(model.find).toHaveBeenCalledWith({
      status: 'active',
      _id: { $gt: new Types.ObjectId(idA) },
    });

    expect(query.limit).toHaveBeenCalledWith(2);

    expect(result).toEqual({
      organizationIds: [idB],
      nextCursor: idB,
      hasMore: true,
    });
  });

  it('returns an empty terminal page when no active organizations remain', async () => {
    mockRows([]);

    const result = await service.listActiveOrganizationIds({
      afterId: idC,
      limit: 50,
    });

    expect(result).toEqual({
      organizationIds: [],
      nextCursor: null,
      hasMore: false,
    });
  });

  it('rejects invalid cursors before querying the model', async () => {
    await expect(
      service.listActiveOrganizationIds({ afterId: 'not-an-object-id' }),
    ).rejects.toThrow(BadRequestException);

    expect(model.find).not.toHaveBeenCalled();
  });

  it.each([0, -1, 501, 1.5, NaN])(
    'rejects invalid batch limits: %s',
    async (limit) => {
      await expect(
        service.listActiveOrganizationIds({ limit }),
      ).rejects.toThrow(BadRequestException);

      expect(model.find).not.toHaveBeenCalled();
    },
  );

  it('accepts the maximum supported batch size', async () => {
    mockRows([]);

    await service.listActiveOrganizationIds({ limit: 500 });

    expect(query.limit).toHaveBeenCalledWith(501);
  });
});

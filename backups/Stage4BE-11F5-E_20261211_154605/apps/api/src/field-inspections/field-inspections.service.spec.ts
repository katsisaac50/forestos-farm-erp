import { FieldInspectionsService } from './field-inspections.service';
import { NotFoundException } from '@nestjs/common';

describe('FieldInspectionsService tenant scoping', () => {
  const session: any = {};
  const audit: any = { recordForTenant: jest.fn().mockResolvedValue(undefined) };
  const uow: any = { run: jest.fn(async (work: any) => work(session)) };
  const model: any = { find: jest.fn(), findOne: jest.fn() };
  const context: any = { organizationId: '64b000000000000000000001', userId: '64b000000000000000000010', roles: ['owner'] };
  const user = { email: 'owner@example.test', roles: ['viewer'] };
  let service: FieldInspectionsService;
  beforeEach(() => { jest.clearAllMocks(); service = new FieldInspectionsService(model, audit, uow); });

  it('scopes manager listing to the trusted organisation despite JWT role claims', async () => {
    const chain: any = { sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) };
    model.find.mockReturnValue(chain);
    await service.list(context, user);
    expect(model.find).toHaveBeenCalledWith(expect.objectContaining({ organizationId: context.organizationId }));
  });
  it('scopes worker listing by both organisation and assigned identity', async () => {
    const chain: any = { sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) };
    model.find.mockReturnValue(chain);
    await service.list({ ...context, roles: ['field_worker'] }, { email: 'worker@example.test', roles: ['owner'] });
    expect(model.find).toHaveBeenCalledWith(expect.objectContaining({ organizationId: context.organizationId, assignedTo: 'worker@example.test' }));
  });
  it('uses organisation-scoped findOne rather than findById for submit', async () => {
    const chain: any = { session: jest.fn().mockResolvedValue(null) };
    model.findOne.mockReturnValue(chain);
    await expect(service.submit('64b000000000000000000099', {}, user, context)).rejects.toBeInstanceOf(NotFoundException);
    expect(model.findOne).toHaveBeenCalledWith(expect.objectContaining({ organizationId: context.organizationId, _id: '64b000000000000000000099' }));
    expect((model as any).findById).toBeUndefined();
  });
});


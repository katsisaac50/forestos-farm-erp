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


// STAGE4BE_11F5_E_FIELD_WRITE_TESTS
describe('FieldInspectionsService tenant write and audit transaction', () => {
  const session: any = { id: 'field-session' };
  const saved = { _id: '64b000000000000000000099', title: 'Block inspection' };
  const audit: any = { recordForTenant: jest.fn().mockResolvedValue(undefined) };
  const uow: any = { run: jest.fn(async (work: any) => work(session)) };
  const model: any = { create: jest.fn().mockResolvedValue([saved]) };
  const context: any = { organizationId: '64b000000000000000000001', userId: '64b000000000000000000010', roles: ['manager'] };
  const user = { email: 'manager@example.test' };
  let service: FieldInspectionsService;
  beforeEach(() => {
    jest.clearAllMocks();
    model.create.mockResolvedValue([saved]);
    audit.recordForTenant.mockResolvedValue(undefined);
    uow.run.mockImplementation(async (work: any) => work(session));
    service = new FieldInspectionsService(model, audit, uow);
  });

  it('stamps trusted organisation and creator on a new inspection and audits in the same session', async () => {
    const dto: any = {
      title: ' Block inspection ', activityType: 'eucalyptus', inspectionType: 'routine',
      assignedTo: 'worker@example.test', locationLabel: 'North block',
      latitude: 0.4, longitude: 32.5, organizationId: '64b000000000000000000099',
      createdBy: 'attacker-controlled',
    };
    await service.create(dto, user, context);
    expect(model.create).toHaveBeenCalledTimes(1);
    const [documents, options] = model.create.mock.calls[0];
    expect(Array.isArray(documents)).toBe(true);
    expect(documents[0]).toMatchObject({
      organizationId: context.organizationId,
      createdBy: context.userId,
      title: 'Block inspection',
      assignedTo: 'worker@example.test',
      status: 'open',
    });
    expect(documents[0].organizationId).not.toBe(dto.organizationId);
    expect(documents[0].createdBy).not.toBe(dto.createdBy);
    expect(options.session).toBe(session);
    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: context.organizationId, actorEmail: user.email }),
      'created', 'field_inspection', saved._id,
      expect.any(String), expect.objectContaining({ organizationId: context.organizationId }), session,
    );
  });
});

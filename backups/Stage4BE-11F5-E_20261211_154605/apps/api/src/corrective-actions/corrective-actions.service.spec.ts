import { CorrectiveActionsService } from './corrective-actions.service';
import { NotFoundException } from '@nestjs/common';

describe('CorrectiveActionsService tenant scoping', () => {
  const session: any = {};
  const audit: any = { recordForTenant: jest.fn().mockResolvedValue(undefined) };
  const uow: any = { run: jest.fn(async (work: any) => work(session)) };
  const model: any = { find: jest.fn(), findOne: jest.fn() };
  const inspections: any = { findOne: jest.fn() };
  const manager = { email: 'manager@example.test', roles: ['viewer'] };
  const context: any = { organizationId: '64b000000000000000000001', userId: '64b000000000000000000010', roles: ['manager'] };
  let service: CorrectiveActionsService;
  beforeEach(() => { jest.clearAllMocks(); service = new CorrectiveActionsService(model, inspections, audit, uow); });

  it('scopes list query to trusted organisation', async () => {
    const chain: any = { sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) };
    model.find.mockReturnValue(chain);
    await service.list(manager, context);
    expect(model.find).toHaveBeenCalledWith(expect.objectContaining({ organizationId: context.organizationId }));
  });
  it('scopes analytics query to trusted organisation', async () => {
    const chain: any = { limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) };
    model.find.mockReturnValue(chain);
    const result = await service.analytics(manager, context);
    expect(model.find).toHaveBeenCalledWith(expect.objectContaining({ organizationId: context.organizationId }));
    expect(result).toMatchObject({ total: 0, byStatus: { open: 0, in_progress: 0, submitted: 0, closed: 0 }, overdue: 0 });
  });
  it('does not find a source inspection outside the active organisation', async () => {
    const chain: any = { session: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(null) };
    inspections.findOne.mockReturnValue(chain);
    await expect(service.createFromInspection('64b000000000000000000099', { priority: 'high', assignedTo: 'worker@example.test', dueAt: '2026-12-20T00:00:00.000Z' }, manager, context))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(inspections.findOne).toHaveBeenCalledWith(expect.objectContaining({ organizationId: context.organizationId, _id: '64b000000000000000000099' }));
    expect(model.create).toBeUndefined();
  });
});


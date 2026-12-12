import { CorrectiveActionsService } from './corrective-actions.service';
import {NotFoundException, ForbiddenException} from '@nestjs/common';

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
    expect(model.find).toHaveBeenCalledWith(expect.objectContaining({ organizationId: context.organizationId, assignedTo: manager.email }));
  });
  it('scopes analytics query to trusted organisation', async () => {
    const chain: any = { limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) };
    model.find.mockReturnValue(chain);
    const result = await service.analytics(manager, context);
    expect(model.find).toHaveBeenCalledWith(expect.objectContaining({ organizationId: context.organizationId, assignedTo: manager.email }));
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


// STAGE4BE_11F5_E_ACTION_WRITE_TESTS
describe('CorrectiveActionsService tenant writes and transaction boundaries', () => {
  const session: any = { id: 'action-session' };
  const saved = { _id: '64b000000000000000000099', title: 'Fence repair', sourceInspectionId: '64b000000000000000000088' };
  const audit: any = { recordForTenant: jest.fn().mockResolvedValue(undefined) };
  const uow: any = { run: jest.fn(async (work: any) => work(session)) };
  const model: any = { create: jest.fn().mockResolvedValue([saved]), findOne: jest.fn() };
  const inspections: any = { findOne: jest.fn() };
  const context: any = { organizationId: '64b000000000000000000001', userId: '64b000000000000000000010', roles: ['manager'] };
  const user = { email: 'manager@example.test' };
  let service: CorrectiveActionsService;
  beforeEach(() => {
    jest.clearAllMocks();
    model.create.mockResolvedValue([saved]);
    audit.recordForTenant.mockResolvedValue(undefined);
    uow.run.mockImplementation(async (work: any) => work(session));
    service = new CorrectiveActionsService(model, inspections, audit, uow);
  });

  it('stamps trusted organisation and creator on a direct corrective action and audits atomically', async () => {
    const dto: any = {
      title: ' Fence repair ', description: ' Repair north fence ', priority: 'high',
      assignedTo: 'worker@example.test', dueAt: '2026-12-20T00:00:00.000Z',
      organizationId: '64b000000000000000000099', createdBy: 'attacker-controlled',
    };
    await service.create(dto, user, context);
    const [documents, options] = model.create.mock.calls[0];
    expect(documents[0]).toMatchObject({
      organizationId: context.organizationId, createdBy: context.userId,
      title: 'Fence repair', description: 'Repair north fence',
      assignedTo: 'worker@example.test', status: 'open',
    });
    expect(documents[0].organizationId).not.toBe(dto.organizationId);
    expect(documents[0].createdBy).not.toBe(dto.createdBy);
    expect(options.session).toBe(session);
    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: context.organizationId, actorEmail: user.email }),
      'created', 'corrective_action', saved._id,
      expect.any(String), expect.objectContaining({ organizationId: context.organizationId }), session,
    );
  });

  it('scopes unresolved duplicate detection to the active organisation and shares the transaction session', async () => {
    const inspection = {
      _id: '64b000000000000000000088', title: 'Inspection 88', status: 'submitted',
      assignedTo: user.email, findings: 'Loose fence', correctiveAction: 'Repair fence',
      blockCode: 'B-01', locationLabel: 'North block',
    };
    const sourceQuery: any = { session: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(inspection) };
    const duplicateQuery: any = { session: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(null) };
    inspections.findOne.mockReturnValue(sourceQuery);
    model.findOne.mockReturnValue(duplicateQuery);
    model.create.mockResolvedValue([saved]);

    await service.createFromInspection(
      inspection._id,
      { priority: 'high', assignedTo: 'worker@example.test', dueAt: '2026-12-20T00:00:00.000Z' } as any,
      user, context,
    );

    expect(inspections.findOne).toHaveBeenCalledWith(expect.objectContaining({
      _id: inspection._id, organizationId: context.organizationId,
    }));
    expect(sourceQuery.session).toHaveBeenCalledWith(session);
    expect(model.findOne).toHaveBeenCalledWith(expect.objectContaining({
      sourceInspectionId: inspection._id, organizationId: context.organizationId,
      status: { $ne: 'closed' },
    }));
    expect(duplicateQuery.session).toHaveBeenCalledWith(session);
    const [documents, options] = model.create.mock.calls[0];
    expect(documents[0]).toMatchObject({
      organizationId: context.organizationId, createdBy: context.userId,
      sourceInspectionId: inspection._id, status: 'open',
    });
    expect(options.session).toBe(session);
    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: context.organizationId, actorEmail: user.email }),
      'created', 'corrective_action', saved._id,
      expect.any(String), expect.objectContaining({ organizationId: context.organizationId, sourceInspectionId: inspection._id }), session,
    );
  });

  it('returns not found for an update ID outside the active organisation', async () => {
    const scopedQuery: any = { session: jest.fn().mockResolvedValue(null) };
    model.findOne.mockReturnValue(scopedQuery);
    await expect(service.update(
      '64b000000000000000000099', { status: 'in_progress' } as any, user, context,
    )).rejects.toBeInstanceOf(NotFoundException);
    expect(model.findOne).toHaveBeenCalledWith(expect.objectContaining({
      _id: '64b000000000000000000099', organizationId: context.organizationId,
    }));
    expect(model.findById).toBeUndefined();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });
});


// STAGE4BE_11F5_H7_PERMISSION_REGRESSION_TESTS
describe('CorrectiveActionsService assignment and owner permissions', () => {
  const id = '64b000000000000000000099';
  const context: any = {
    organizationId: '64b000000000000000000001',
    userId: '64b000000000000000000010',
    roles: ['field_worker'],
  };
  const user = { email: 'worker@example.test' };
  const dto: any = { status: 'in_progress' };

  function setup(assignedTo: string, roles: string[] = ['field_worker']) {
    const session: any = { id: 'h7-action-session' };
    const row: any = {
      _id: id,
      title: 'Fence repair',
      assignedTo,
      status: 'open',
      save: jest.fn().mockResolvedValue(undefined),
    };
    const query: any = {
      session: jest.fn().mockResolvedValue(row),
    };
    const model: any = {
      findOne: jest.fn().mockReturnValue(query),
    };
    const inspections: any = { findOne: jest.fn() };
    const audit: any = {
      recordForTenant: jest.fn().mockResolvedValue(undefined),
    };
    const uow: any = {
      run: jest.fn(async (work: any) => work(session)),
    };
    const service = new CorrectiveActionsService(
      model, inspections, audit, uow,
    );

    return {
      service,
      row,
      model,
      audit,
      context: { ...context, roles },
    };
  }

  it('denies a non-owner updating another member corrective action', async () => {
    const state = setup('another@example.test');

    await expect(
      state.service.update(id, dto, user, state.context),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(state.row.save).not.toHaveBeenCalled();
    expect(state.audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('allows an assigned member to update their own corrective action case-insensitively', async () => {
    const state = setup('Worker@Example.test');

    await state.service.update(id, dto, user, state.context);

    expect(state.row.status).toBe('in_progress');
    expect(state.row.save).toHaveBeenCalled();
    expect(state.audit.recordForTenant).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: context.organizationId }),
      'updated',
      'corrective_action',
      id,
      expect.any(String),
      expect.objectContaining({
        organizationId: context.organizationId,
        status: 'in_progress',
      }),
      expect.anything(),
    );
  });

  it('allows an organisation owner to update another member corrective action', async () => {
    const state = setup('another@example.test', ['owner']);

    await state.service.update(id, dto, user, state.context);

    expect(state.row.status).toBe('in_progress');
    expect(state.row.save).toHaveBeenCalled();
    expect(state.audit.recordForTenant).toHaveBeenCalled();
  });
});

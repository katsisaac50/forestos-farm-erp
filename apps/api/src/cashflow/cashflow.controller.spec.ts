import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CashflowController } from './cashflow.controller';

describe('CashflowController tenant authorization', () => {
  const orgId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const userId = '111111111111111111111111';
  const context = {
    organizationId: orgId,
    userId,
    roles: ['owner'],
  };

  let controller: CashflowController;
  let service: any;
  let organizationAccess: any;

  beforeEach(() => {
    service = {
      dashboard: jest.fn().mockResolvedValue({ dashboard: true }),
      listPositions: jest.fn().mockResolvedValue([]),
      createPosition: jest.fn().mockResolvedValue({ created: 'position' }),
      listPlans: jest.fn().mockResolvedValue([]),
      createPlan: jest.fn().mockResolvedValue({ created: 'plan' }),
      listDecisions: jest.fn().mockResolvedValue([]),
      createDecision: jest.fn().mockResolvedValue({ created: 'decision' }),
    };

    organizationAccess = {
      resolveContext: jest.fn().mockResolvedValue(context),
    };

    controller = new CashflowController(service, organizationAccess);
  });

  it('rejects a request without an authenticated user ID', async () => {
    await expect(
      controller.dashboard({ user: {} }, orgId),
    ).rejects.toThrow(BadRequestException);

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.dashboard).not.toHaveBeenCalled();
  });

  it('rejects a request without X-Organization-Id', async () => {
    await expect(
      controller.dashboard({ user: { sub: userId } }, undefined),
    ).rejects.toThrow(BadRequestException);

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.dashboard).not.toHaveBeenCalled();
  });

  it('uses the authenticated user and requested organization to resolve context', async () => {
    await controller.dashboard(
      { user: { sub: userId } },
      orgId,
    );

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(
      userId,
      orgId,
    );
    expect(service.dashboard).toHaveBeenCalledWith(context);
  });

  it('supports the authenticated userId claim when sub is absent', async () => {
    await controller.positions(
      { user: { userId } },
      orgId,
    );

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(
      userId,
      orgId,
    );
    expect(service.listPositions).toHaveBeenCalledWith(context);
  });

  it('supports the authenticated id claim when sub and userId are absent', async () => {
    await controller.plans(
      { user: { id: userId } },
      orgId,
    );

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(
      userId,
      orgId,
    );
    expect(service.listPlans).toHaveBeenCalledWith(context);
  });

  it.each([
    ['dashboard', async (req: any) => controller.dashboard(req, orgId), 'dashboard'],
    ['positions', async (req: any) => controller.positions(req, orgId), 'listPositions'],
    ['plans', async (req: any) => controller.plans(req, orgId), 'listPlans'],
    ['decisions', async (req: any) => controller.decisions(req, orgId), 'listDecisions'],
  ])('resolves membership before the %s read operation', async (_name, invoke, method) => {
    await invoke({ user: { sub: userId } });

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(userId, orgId);
    expect(service[method]).toHaveBeenCalledWith(context);
  });

  it.each([
    [
      'positions',
      async (req: any, body: any) => controller.createPosition(body, req, orgId),
      'createPosition',
    ],
    [
      'plans',
      async (req: any, body: any) => controller.createPlan(body, req, orgId),
      'createPlan',
    ],
    [
      'decisions',
      async (req: any, body: any) => controller.createDecision(body, req, orgId),
      'createDecision',
    ],
  ])('resolves membership and passes the authenticated actor for %s creation', async (_name, invoke, method) => {
    const req = { user: { sub: userId, email: 'owner@example.com' } };
    const body = { note: 'test payload' };

    await invoke(req, body);

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(userId, orgId);
    expect(service[method]).toHaveBeenCalledWith(
      body,
      req.user,
      context,
    );
  });

  it('propagates a membership resolver rejection without calling the service', async () => {
    organizationAccess.resolveContext.mockRejectedValue(
      new BadRequestException('Membership is inactive'),
    );

    await expect(
      controller.dashboard({ user: { sub: userId } }, orgId),
    ).rejects.toThrow('Membership is inactive');

    expect(service.dashboard).not.toHaveBeenCalled();
  });

  // STAGE4AD_ROLE_DENIAL_TEST
  it.each(['manager', 'field_worker', 'viewer', 'unknown_role'])(
    'denies the %s organization role before cashflow service access',
    async (role) => {
      organizationAccess.resolveContext.mockResolvedValue({
        ...context,
        roles: [role],
      });

      await expect(
        controller.dashboard({ user: { sub: userId } }, orgId),
      ).rejects.toThrow(ForbiddenException);

      expect(service.dashboard).not.toHaveBeenCalled();
    },
  );
});

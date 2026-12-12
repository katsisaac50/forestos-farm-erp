import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { InvestmentController } from './investment.controller';

describe('InvestmentController finance authorization', () => {
  const orgId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const userId = '111111111111111111111111';

  const context = {
    organizationId: orgId,
    userId,
    roles: ['owner'],
  };

  let controller: InvestmentController;
  let service: any;
  let organizationAccess: any;

  const req = {
    user: {
      sub: userId,
      email: 'owner@example.com',
    },
  };

  beforeEach(() => {
    service = {
      dashboard: jest.fn().mockResolvedValue({}),
      listScenarios: jest.fn().mockResolvedValue([]),
      createScenario: jest.fn().mockResolvedValue({}),
      updateStatus: jest.fn().mockResolvedValue({}),
      createDecision: jest.fn().mockResolvedValue({}),
    };

    organizationAccess = {
      resolveContext: jest.fn().mockResolvedValue(context),
    };

    controller = new InvestmentController(service, organizationAccess);
  });

  it('resolves active membership and forwards the canonical context for dashboard access', async () => {
    await controller.dashboard(req, orgId);

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(
      userId,
      orgId,
    );

    expect(service.dashboard).toHaveBeenCalledWith(context);
  });

  it.each(['owner', 'admin', 'finance'])(
    'allows the %s organization role',
    async (role) => {
      const roleContext = { ...context, roles: [role] };
      organizationAccess.resolveContext.mockResolvedValue(roleContext);

      await controller.dashboard(req, orgId);

      expect(service.dashboard).toHaveBeenCalledWith(roleContext);
    },
  );

  it.each(['manager', 'field_worker', 'viewer', 'unknown_role'])(
    'denies the %s organization role before service access',
    async (role) => {
      organizationAccess.resolveContext.mockResolvedValue({
        ...context,
        roles: [role],
      });

      await expect(
        controller.dashboard(req, orgId),
      ).rejects.toThrow(ForbiddenException);

      expect(service.dashboard).not.toHaveBeenCalled();
    },
  );

  it('rejects a missing organization header before membership lookup', async () => {
    await expect(
      controller.dashboard(req, undefined),
    ).rejects.toThrow(BadRequestException);

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.dashboard).not.toHaveBeenCalled();
  });

  it('rejects a missing authenticated user ID', async () => {
    await expect(
      controller.dashboard({ user: {} }, orgId),
    ).rejects.toThrow(BadRequestException);

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.dashboard).not.toHaveBeenCalled();
  });

  it('does not call the service when membership resolution fails', async () => {
    organizationAccess.resolveContext.mockRejectedValue(
      new ForbiddenException(),
    );

    await expect(
      controller.scenarios(req, orgId),
    ).rejects.toThrow(ForbiddenException);

    expect(service.listScenarios).not.toHaveBeenCalled();
  });

  it('forwards the authenticated user and trusted context to scenario creation', async () => {
    const body = {
      scenarioCode: 'EUC-001',
      organizationId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
    };

    await controller.createScenario(body, req, orgId);

    expect(service.createScenario).toHaveBeenCalledWith(
      body,
      req.user,
      context,
    );
  });

  it('forwards the trusted context to status updates', async () => {
    const body = { status: 'approved' };

    await controller.updateStatus('scenario-a', body, req, orgId);

    expect(service.updateStatus).toHaveBeenCalledWith(
      'scenario-a',
      body,
      req.user,
      context,
    );
  });

  it('forwards the trusted context to decision creation', async () => {
    const body = {
      decisionCode: 'DEC-001',
      organizationId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
    };

    await controller.createDecision(body, req, orgId);

    expect(service.createDecision).toHaveBeenCalledWith(
      body,
      req.user,
      context,
    );
  });
});
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { HarvestController } from './harvest.controller';
import { OrganizationContext } from '../organizations/organization-context';

describe('HarvestController tenant access', () => {
  const orgId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const ctx = {
    organizationId: orgId,
    userId: '111111111111111111111111',
    roles: ['owner'],
  } as OrganizationContext;
  const req = {
    user: {
      sub: '111111111111111111111111',
      email: 'owner@example.com',
    },
  };

  let service: any;
  let access: any;
  let controller: HarvestController;

  beforeEach(() => {
    service = {
      listPlans: jest.fn().mockResolvedValue([]),
      createPlan: jest.fn().mockResolvedValue({}),
      updatePlan: jest.fn().mockResolvedValue({}),
      listQuotes: jest.fn().mockResolvedValue([]),
      createQuote: jest.fn().mockResolvedValue({}),
      listCosts: jest.fn().mockResolvedValue([]),
      createCost: jest.fn().mockResolvedValue({}),
      scenario: jest.fn().mockResolvedValue({}),
    };
    access = {
      resolveContext: jest.fn().mockResolvedValue(ctx),
    };
    controller = new HarvestController(service, access);
  });

  it('resolves authenticated membership before listing plans', async () => {
    await controller.plans(req, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(req.user.sub, orgId);
    expect(service.listPlans).toHaveBeenCalledWith(ctx);
  });

  it('resolves membership before creating a plan', async () => {
    const body = { planName: 'Plan' };

    await controller.createPlan(body, req, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(req.user.sub, orgId);
    expect(service.createPlan).toHaveBeenCalledWith(body, req.user, ctx);
  });

  it('resolves membership before updating a plan', async () => {
    const body = { planName: 'Updated' };

    await controller.updatePlan('plan-1', body, req, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(req.user.sub, orgId);
    expect(service.updatePlan).toHaveBeenCalledWith('plan-1', body, req.user, ctx);
  });

  it('resolves membership before listing quotes', async () => {
    await controller.quotes(req, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(req.user.sub, orgId);
    expect(service.listQuotes).toHaveBeenCalledWith(ctx);
  });

  it('resolves membership before creating a quote', async () => {
    const body = { buyerName: 'Buyer' };

    await controller.createQuote(body, req, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(req.user.sub, orgId);
    expect(service.createQuote).toHaveBeenCalledWith(body, req.user, ctx);
  });

  it('resolves membership before listing costs', async () => {
    await controller.costs('plan-1', req, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(req.user.sub, orgId);
    expect(service.listCosts).toHaveBeenCalledWith('plan-1', ctx);
  });

  it('resolves membership before creating a cost', async () => {
    const body = { planId: 'plan-1' };

    await controller.createCost(body, req, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(req.user.sub, orgId);
    expect(service.createCost).toHaveBeenCalledWith(body, req.user, ctx);
  });

  it('resolves membership before calculating a scenario', async () => {
    await controller.scenario('plan-1', 'quote-1', req, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(req.user.sub, orgId);
    expect(service.scenario).toHaveBeenCalledWith('plan-1', 'quote-1', ctx);
  });

  it('supports authenticated userId when sub is absent', async () => {
    const alternateRequest = { user: { userId: '222222222222222222222222' } };

    await controller.plans(alternateRequest, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(
      alternateRequest.user.userId,
      orgId,
    );
  });

  it('supports authenticated id when sub and userId are absent', async () => {
    const alternateRequest = { user: { id: '333333333333333333333333' } };

    await controller.plans(alternateRequest, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(
      alternateRequest.user.id,
      orgId,
    );
  });

  it('rejects requests without an authenticated user ID before membership lookup', async () => {
    await expect(controller.plans({ user: {} }, orgId))
      .rejects.toThrow(BadRequestException);

    expect(access.resolveContext).not.toHaveBeenCalled();
    expect(service.listPlans).not.toHaveBeenCalled();
  });

  it('rejects requests without an organization header before membership lookup', async () => {
    await expect(controller.plans(req, undefined))
      .rejects.toThrow(BadRequestException);

    expect(access.resolveContext).not.toHaveBeenCalled();
    expect(service.listPlans).not.toHaveBeenCalled();
  });

  it('does not call the service when membership resolution rejects access', async () => {
    access.resolveContext.mockRejectedValue(new Error('No active membership'));

    await expect(controller.plans(req, orgId)).rejects.toThrow('No active membership');

    expect(service.listPlans).not.toHaveBeenCalled();
  });

  describe('organization membership authorization matrix', () => {
    const membershipRoles = [
      'owner',
      'admin',
      'manager',
      'finance',
      'field_worker',
      'viewer',
    ];

    const readRoles = membershipRoles;
    const planManagementRoles = ['owner', 'admin', 'manager'];
    const costManagementRoles = ['owner', 'admin', 'manager', 'finance'];

    const endpoints = [
      {
        name: 'GET plans',
        serviceMethod: 'listPlans',
        allowedRoles: readRoles,
        invoke: () => controller.plans(req, orgId),
      },
      {
        name: 'POST plans',
        serviceMethod: 'createPlan',
        allowedRoles: planManagementRoles,
        invoke: () => controller.createPlan({ planName: 'Test' }, req, orgId),
      },
      {
        name: 'PATCH plans',
        serviceMethod: 'updatePlan',
        allowedRoles: planManagementRoles,
        invoke: () => controller.updatePlan('plan-1', { planName: 'Test' }, req, orgId),
      },
      {
        name: 'GET quotes',
        serviceMethod: 'listQuotes',
        allowedRoles: readRoles,
        invoke: () => controller.quotes(req, orgId),
      },
      {
        name: 'POST quotes',
        serviceMethod: 'createQuote',
        allowedRoles: planManagementRoles,
        invoke: () => controller.createQuote({ buyerName: 'Test' }, req, orgId),
      },
      {
        name: 'GET costs',
        serviceMethod: 'listCosts',
        allowedRoles: readRoles,
        invoke: () => controller.costs('plan-1', req, orgId),
      },
      {
        name: 'POST costs',
        serviceMethod: 'createCost',
        allowedRoles: costManagementRoles,
        invoke: () => controller.createCost({ planId: 'plan-1' }, req, orgId),
      },
      {
        name: 'GET scenario',
        serviceMethod: 'scenario',
        allowedRoles: readRoles,
        invoke: () => controller.scenario('plan-1', 'quote-1', req, orgId),
      },
    ];

    for (const endpoint of endpoints) {
      for (const role of membershipRoles) {
        const permitted = endpoint.allowedRoles.includes(role);

        it(
          `${endpoint.name} ${permitted ? 'allows' : 'denies'} membership role ${role}`,
          async () => {
            access.resolveContext.mockResolvedValue({
              ...ctx,
              roles: [role],
            });

            if (permitted) {
              await endpoint.invoke();

              expect((service as any)[endpoint.serviceMethod]).toHaveBeenCalled();
            } else {
              await expect(endpoint.invoke()).rejects.toThrow(ForbiddenException);

              expect((service as any)[endpoint.serviceMethod]).not.toHaveBeenCalled();
            }
          },
        );
      }

      for (const invalidRoles of [[], ['unknown_role']]) {
        it(
          `${endpoint.name} denies invalid membership roles ${JSON.stringify(invalidRoles)}`,
          async () => {
            access.resolveContext.mockResolvedValue({
              ...ctx,
              roles: invalidRoles,
            });

            await expect(endpoint.invoke()).rejects.toThrow(ForbiddenException);

            expect((service as any)[endpoint.serviceMethod]).not.toHaveBeenCalled();
          },
        );
      }
    }
  });
});

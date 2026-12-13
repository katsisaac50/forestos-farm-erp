import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { FinancialInvestigationController } from './financial-investigation.controller';

describe('FinancialInvestigationController tenant boundary', () => {
  const orgId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const userId = '111111111111111111111111';

  const context = {
    organizationId: orgId,
    userId,
    roles: ['owner'],
  };

  let controller: FinancialInvestigationController;
  let service: any;
  let organizationAccess: any;

  beforeEach(() => {
    service = {
      list: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ investigationId: 'INV-1' }),
      update: jest.fn().mockResolvedValue({ investigationId: 'INV-1' }),
    };

    organizationAccess = {
      resolveContext: jest.fn().mockResolvedValue(context),
    };

    controller = new FinancialInvestigationController(
      service,
      organizationAccess,
    );
  });

  it('resolves membership and passes canonical context for list', async () => {
    const req = { user: { sub: userId, email: 'owner@example.com' } };

    await controller.list('2026-11', 'Open', req, orgId);

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(userId, orgId);
    expect(service.list).toHaveBeenCalledWith('2026-11', 'Open', context);
  });

  it('resolves membership and passes the authenticated actor for create', async () => {
    const req = { user: { sub: userId, email: ' OWNER@EXAMPLE.COM ' } };
    const dto = { title: 'Review missing receipt' };

    await controller.create(dto as any, req, orgId);

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(userId, orgId);
    expect(service.create).toHaveBeenCalledWith(
      dto,
      'owner@example.com',
      context,
    );
  });

  it('resolves membership and passes the authenticated actor for update', async () => {
    const req = { user: { sub: userId, email: ' OWNER@EXAMPLE.COM ' } };
    const dto = { status: 'Under investigation' };

    await controller.update('INV-1', dto as any, req, orgId);

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(userId, orgId);
    expect(service.update).toHaveBeenCalledWith(
      'INV-1',
      dto,
      'owner@example.com',
      context,
    );
  });

  it.each([
    ['userId', { userId }],
    ['id', { id: userId }],
  ])('accepts the authenticated identity fallback %s', async (_label, identity) => {
    const req = { user: { ...identity, email: 'owner@example.com' } };

    await controller.list(undefined, undefined, req, orgId);

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(userId, orgId);
  });

  it('rejects a missing authenticated user ID before service access', async () => {
    await expect(
      controller.list(undefined, undefined, { user: {} }, orgId),
    ).rejects.toThrow('Authenticated user ID is missing');

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.list).not.toHaveBeenCalled();
  });

  it('rejects a missing organization header before service access', async () => {
    await expect(
      controller.list(undefined, undefined, { user: { sub: userId } }, undefined),
    ).rejects.toThrow('Set X-Organization-Id');

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.list).not.toHaveBeenCalled();
  });

  it.each([
    ['username', { sub: userId, username: '  FIELD.OPERATOR  ' }, 'field.operator'],
    ['subject ID', { sub: '  USER-123  ' }, 'user-123'],
  ])('uses the authenticated %s when email is unavailable', async (_label, identity, expected) => {
    await controller.create(
      {} as any,
      { user: identity },
      orgId,
    );

    expect(service.create).toHaveBeenCalledWith({}, expected, context);
  });

  it('rejects actor creation when email, username and subject ID are all missing', async () => {
    await expect(
      controller.create({} as any, { user: { userId } }, orgId),
    ).rejects.toThrow('Authenticated user identity is missing');

    expect(service.create).not.toHaveBeenCalled();
  });

  it('propagates membership rejection without calling the service', async () => {
    organizationAccess.resolveContext.mockRejectedValue(
      new BadRequestException('Membership is inactive'),
    );

    await expect(
      controller.list(undefined, undefined, { user: { sub: userId } }, orgId),
    ).rejects.toThrow('Membership is inactive');

    expect(service.list).not.toHaveBeenCalled();
  });

  // STAGE4AD_ROLE_DENIAL_TEST
  it.each(['manager', 'field_worker', 'viewer', 'unknown_role'])(
    'denies the %s organization role before investigation service access',
    async (role) => {
      organizationAccess.resolveContext.mockResolvedValue({
        ...context,
        roles: [role],
      });

      await expect(
        controller.list(undefined, undefined, { user: { sub: userId } }, orgId),
      ).rejects.toThrow(ForbiddenException);

      expect(service.list).not.toHaveBeenCalled();
    },
  );
});

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { FinancialReconciliationController } from './financial-reconciliation.controller';

describe('FinancialReconciliationController', () => {
  let controller: FinancialReconciliationController;
  let service: any;
  let organizationAccess: any;

  const context = {
    organizationId: '6aec29f09b731c98872ca3d6',
    userId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    roles: ['owner'],
  };

  const req = {
    user: {
      sub: 'aaaaaaaaaaaaaaaaaaaaaaaa',
      email: 'owner@example.invalid',
    },
  };

  beforeEach(() => {
    service = {
      list: jest.fn(),
      create: jest.fn(),
      review: jest.fn(),
    };

    organizationAccess = {
      resolveContext: jest.fn().mockResolvedValue(context),
    };

    controller = new FinancialReconciliationController(
      service,
      organizationAccess,
    );
  });

  it('rejects a request without an authenticated user ID', async () => {
    await expect(
      controller.list(undefined, { user: {} }, context.organizationId),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.list).not.toHaveBeenCalled();
  });

  it('rejects a request without an organization header', async () => {
    await expect(
      controller.list(undefined, req, undefined),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.list).not.toHaveBeenCalled();
  });

  it('resolves membership and passes canonical context to list', async () => {
    service.list.mockResolvedValue([]);

    await controller.list('2026-11', req, context.organizationId);

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(
      req.user.sub,
      context.organizationId,
    );

    expect(service.list).toHaveBeenCalledWith('2026-11', context);
  });

  it('supports userId and id authentication claim fallbacks', async () => {
    organizationAccess.resolveContext.mockResolvedValue(context);

    await controller.list(
      undefined,
      { user: { userId: 'fallback-user' } },
      context.organizationId,
    );

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(
      'fallback-user',
      context.organizationId,
    );

    organizationAccess.resolveContext.mockClear();

    await controller.list(
      undefined,
      { user: { id: 'fallback-id' } },
      context.organizationId,
    );

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(
      'fallback-id',
      context.organizationId,
    );
  });

  it('passes the authenticated user and canonical context to create', async () => {
    const dto = { accountName: 'Main bank' };

    await controller.create(dto as any, req, context.organizationId);

    expect(service.create).toHaveBeenCalledWith(dto, req.user, context);
  });

  it('passes review arguments and canonical context to review', async () => {
    await controller.review(
      'aaaaaaaaaaaaaaaaaaaaaaaa',
      'Reviewed',
      req,
      context.organizationId,
    );

    expect(service.review).toHaveBeenCalledWith(
      'aaaaaaaaaaaaaaaaaaaaaaaa',
      req.user,
      'Reviewed',
      context,
    );
  });

  it('does not call the service when membership resolution rejects', async () => {
    organizationAccess.resolveContext.mockRejectedValue(
      new Error('Membership denied'),
    );

    await expect(
      controller.list(undefined, req, context.organizationId),
    ).rejects.toThrow('Membership denied');

    expect(service.list).not.toHaveBeenCalled();
  });

  // STAGE4AD_ROLE_DENIAL_TEST
  it.each(['manager', 'field_worker', 'viewer', 'unknown_role'])(
    'denies the %s organization role before reconciliation service access',
    async (role) => {
      organizationAccess.resolveContext.mockResolvedValue({
        ...context,
        roles: [role],
      });

      await expect(
        controller.list(undefined, req, context.organizationId),
      ).rejects.toThrow(ForbiddenException);

      expect(service.list).not.toHaveBeenCalled();
    },
  );
});

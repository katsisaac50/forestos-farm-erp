import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { FinancialExceptionsController } from './financial-exceptions.controller';

describe('FinancialExceptionsController', () => {
  const context = {
    organizationId: '6aec29f09b731c98872ca3d6',
    userId: '6aec29f09b731c98872ca3d7',
    roles: ['owner'],
  };

  let controller: FinancialExceptionsController;
  let service: { report: jest.Mock };
  let organizationAccess: { resolveContext: jest.Mock };

  beforeEach(() => {
    service = {
      report: jest.fn().mockResolvedValue({ month: '2026-11' }),
    };

    organizationAccess = {
      resolveContext: jest.fn().mockResolvedValue(context),
    };

    controller = new FinancialExceptionsController(
      service as any,
      organizationAccess as any,
    );
  });

  it('resolves membership using the authenticated subject and organization header', async () => {
    await controller.report(
      '2026-11',
      { user: { sub: context.userId } },
      context.organizationId,
    );

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(
      context.userId,
      context.organizationId,
    );
  });

  it('supports the authenticated userId claim fallback', async () => {
    await controller.report(
      '2026-11',
      { user: { userId: context.userId } },
      context.organizationId,
    );

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(
      context.userId,
      context.organizationId,
    );
  });

  it('supports the authenticated id claim fallback', async () => {
    await controller.report(
      '2026-11',
      { user: { id: context.userId } },
      context.organizationId,
    );

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(
      context.userId,
      context.organizationId,
    );
  });

  it('rejects a missing authenticated user ID', async () => {
    await expect(
      controller.report('2026-11', { user: {} }, context.organizationId),
    ).rejects.toThrow(BadRequestException);

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.report).not.toHaveBeenCalled();
  });

  it('rejects a missing organization header', async () => {
    await expect(
      controller.report('2026-11', { user: { sub: context.userId } }),
    ).rejects.toThrow(BadRequestException);

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.report).not.toHaveBeenCalled();
  });

  it('passes the requested month and canonical context to the service', async () => {
    await controller.report(
      '2026-11',
      { user: { sub: context.userId } },
      context.organizationId,
    );

    expect(service.report).toHaveBeenCalledWith('2026-11', context);
  });

  it('does not call the service when membership resolution rejects access', async () => {
    organizationAccess.resolveContext.mockRejectedValue(
      new Error('Organization membership is inactive'),
    );

    await expect(
      controller.report(
        '2026-11',
        { user: { sub: context.userId } },
        context.organizationId,
      ),
    ).rejects.toThrow('Organization membership is inactive');

    expect(service.report).not.toHaveBeenCalled();
  });

  // STAGE4AD_ROLE_DENIAL_TEST
  it.each(['manager', 'field_worker', 'viewer', 'unknown_role'])(
    'denies the %s organization role before financial exception service access',
    async (role) => {
      organizationAccess.resolveContext.mockResolvedValue({
        ...context,
        roles: [role],
      });

      await expect(
        controller.report(
          '2026-11',
          { user: { sub: context.userId } },
          context.organizationId,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(service.report).not.toHaveBeenCalled();
    },
  );
});

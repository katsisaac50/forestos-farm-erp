import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { FinanceController } from './finance.controller';

describe('FinanceController finance authorization', () => {
  const orgId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const userId = '111111111111111111111111';

  const context = {
    organizationId: orgId,
    userId,
    roles: ['owner'],
  };

  let controller: FinanceController;
  let service: any;
  let organizationAccess: any;

  beforeEach(() => {
    service = {
      findAll: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ created: true }),
    };

    organizationAccess = {
      resolveContext: jest.fn().mockResolvedValue(context),
    };

    controller = new FinanceController(service, organizationAccess);
  });

  it.each(['owner', 'admin', 'finance'])(
    'allows the %s role to access finance',
    async (role) => {
      organizationAccess.resolveContext.mockResolvedValue({
        ...context,
        roles: [role],
      });

      await controller.all({ user: { sub: userId } }, orgId);

      expect(service.findAll).toHaveBeenCalledWith({
        ...context,
        roles: [role],
      });
    },
  );

  it.each(['manager', 'field_worker', 'viewer', 'unknown_role'])(
    'denies the %s role before finance service access',
    async (role) => {
      organizationAccess.resolveContext.mockResolvedValue({
        ...context,
        roles: [role],
      });

      await expect(
        controller.all({ user: { sub: userId } }, orgId),
      ).rejects.toThrow(ForbiddenException);

      expect(service.findAll).not.toHaveBeenCalled();
    },
  );

  it('normalizes the authenticated actor identity before finance creation', async () => {
    const dto = { description: 'Test finance entry' };

    await controller.create(
      dto as any,
      { user: { sub: userId, email: ' OWNER@EXAMPLE.COM ' } },
      orgId,
    );

    expect(service.create).toHaveBeenCalledWith(
      dto,
      context,
      'owner@example.com',
    );
  });

  it('rejects finance creation when authenticated actor identity is missing', async () => {
    await expect(
      controller.create(
        {} as any,
        { user: { userId } },
        orgId,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(service.create).not.toHaveBeenCalled();
  });
});
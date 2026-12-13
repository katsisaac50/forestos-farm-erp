import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AccountingController } from './accounting.controller';

describe('AccountingController finance authorization', () => {
  const orgId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const userId = '111111111111111111111111';

  const context = {
    organizationId: orgId,
    userId,
    roles: ['owner'],
  };

  let controller: AccountingController;
  let journals: any;
  let organizationAccess: any;

  beforeEach(() => {
    journals = {
      list: jest.fn().mockResolvedValue([]),
      createManual: jest.fn().mockResolvedValue({ created: true }),
    };

    organizationAccess = {
      resolveContext: jest.fn().mockResolvedValue(context),
    };

    controller = new AccountingController(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      journals,
      organizationAccess,
    );
  });

  it.each(['owner', 'admin', 'finance'])(
    'allows the %s role to access accounting',
    async (role) => {
      organizationAccess.resolveContext.mockResolvedValue({
        ...context,
        roles: [role],
      });

      await controller.listJournals(
        { user: { sub: userId } },
        orgId,
      );

      expect(journals.list).toHaveBeenCalled();
    },
  );

  it.each(['manager', 'field_worker', 'viewer', 'unknown_role'])(
    'denies the %s role before accounting service access',
    async (role) => {
      organizationAccess.resolveContext.mockResolvedValue({
        ...context,
        roles: [role],
      });

      await expect(
        controller.listJournals({ user: { sub: userId } }, orgId),
      ).rejects.toThrow(ForbiddenException);

      expect(journals.list).not.toHaveBeenCalled();
    },
  );

  it('normalizes the authenticated actor identity before journal creation', async () => {
    const body = { description: 'Test journal' };

    await controller.createJournal(
      body as any,
      { user: { sub: userId, email: ' OWNER@EXAMPLE.COM ' } },
      orgId,
    );

    expect(journals.createManual).toHaveBeenCalledWith(
      context,
      body,
      'owner@example.com',
    );
  });

  it('rejects journal creation when authenticated actor identity is missing', async () => {
    await expect(
      controller.createJournal(
        {} as any,
        { user: { userId } },
        orgId,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(journals.createManual).not.toHaveBeenCalled();
  });
});
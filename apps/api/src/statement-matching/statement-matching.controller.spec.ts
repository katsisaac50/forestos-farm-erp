import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { StatementMatchingController } from './statement-matching.controller';
import { OrganizationContext } from '../organizations/organization-context';

describe('StatementMatchingController tenant access', () => {
  const orgId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const userId = '111111111111111111111111';
  const ctx = {
    organizationId: orgId,
    userId,
    roles: ['owner'],
  } as OrganizationContext;
  const req = {
    user: {
      sub: userId,
      email: ' OWNER@EXAMPLE.COM ',
    },
  };

  let service: any;
  let access: any;
  let controller: StatementMatchingController;

  beforeEach(() => {
    service = {
      listImports: jest.fn().mockResolvedValue([]),
      getImport: jest.fn().mockResolvedValue({}),
      importCsv: jest.fn().mockResolvedValue({}),
      candidates: jest.fn().mockResolvedValue([]),
      decide: jest.fn().mockResolvedValue({}),
    };

    access = {
      resolveContext: jest.fn().mockResolvedValue(ctx),
    };

    controller = new StatementMatchingController(service, access);
  });

  it('resolves membership before listing imports', async () => {
    await controller.list('2026-12', req, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(userId, orgId);
    expect(service.listImports).toHaveBeenCalledWith('2026-12', ctx);
  });

  it('resolves membership before retrieving an import', async () => {
    await controller.get('import-1', req, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(userId, orgId);
    expect(service.getImport).toHaveBeenCalledWith('import-1', ctx);
  });

  it('resolves membership and normalises actor email before importing', async () => {
    const dto: any = { accountName: 'Bank', csvText: 'unused' };

    await controller.create(dto, req, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(userId, orgId);
    expect(service.importCsv).toHaveBeenCalledWith(
      dto,
      'owner@example.com',
      ctx,
    );
  });

  it('resolves membership before retrieving transaction candidates', async () => {
    await controller.candidates('import-1', 'row-1', req, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(userId, orgId);
    expect(service.candidates).toHaveBeenCalledWith(
      'import-1',
      'row-1',
      ctx,
    );
  });

  it('resolves membership and passes the decision actor and context', async () => {
    const dto: any = {
      decision: 'confirm',
      transactionId: 'transaction-1',
    };

    await controller.decide('import-1', 'row-1', dto, req, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(userId, orgId);
    expect(service.decide).toHaveBeenCalledWith(
      'import-1',
      'row-1',
      'confirm',
      'transaction-1',
      'owner@example.com',
      ctx,
    );
  });

  it('rejects a request without an authenticated user ID', async () => {
    await expect(
      controller.list(undefined, { user: {} }, orgId),
    ).rejects.toThrow(BadRequestException);

    expect(access.resolveContext).not.toHaveBeenCalled();
    expect(service.listImports).not.toHaveBeenCalled();
  });

  it('rejects a request without an organization header', async () => {
    await expect(
      controller.list(undefined, req, undefined),
    ).rejects.toThrow(BadRequestException);

    expect(access.resolveContext).not.toHaveBeenCalled();
    expect(service.listImports).not.toHaveBeenCalled();
  });

  it('does not call the service when membership resolution rejects access', async () => {
    access.resolveContext.mockRejectedValue(
      new Error('No active organization membership'),
    );

    await expect(
      controller.list(undefined, req, orgId),
    ).rejects.toThrow('No active organization membership');

    expect(service.listImports).not.toHaveBeenCalled();
  });

  it('rejects import creation when authenticated actor email is missing', async () => {
    await expect(
      controller.create(
        { accountName: 'Bank' } as any,
        { user: { sub: userId } },
        orgId,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(access.resolveContext).toHaveBeenCalledWith(userId, orgId);
    expect(service.importCsv).not.toHaveBeenCalled();
  });

  it('rejects a decision when authenticated actor email is missing', async () => {
    await expect(
      controller.decide(
        'import-1',
        'row-1',
        { decision: 'ignore' } as any,
        { user: { sub: userId } },
        orgId,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(access.resolveContext).toHaveBeenCalledWith(userId, orgId);
    expect(service.decide).not.toHaveBeenCalled();
  });

  it('supports userId when JWT sub is absent', async () => {
    const alternateRequest = {
      user: { userId: '222222222222222222222222' },
    };

    await controller.list(undefined, alternateRequest, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(
      alternateRequest.user.userId,
      orgId,
    );
  });

  it('supports id when JWT sub and userId are absent', async () => {
    const alternateRequest = {
      user: { id: '333333333333333333333333' },
    };

    await controller.list(undefined, alternateRequest, orgId);

    expect(access.resolveContext).toHaveBeenCalledWith(
      alternateRequest.user.id,
      orgId,
    );
  });

  // STAGE4AD_ROLE_DENIAL_TEST
  it.each(['manager', 'field_worker', 'viewer', 'unknown_role'])(
    'denies the %s organization role before statement matching service access',
    async (role) => {
      access.resolveContext.mockResolvedValue({
        ...ctx,
        roles: [role],
      });

      await expect(
        controller.list(undefined, req, orgId),
      ).rejects.toThrow(ForbiddenException);

      expect(service.listImports).not.toHaveBeenCalled();
    },
  );
});

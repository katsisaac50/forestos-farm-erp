import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { FinancialInvestigationCasesController } from './financial-investigation-cases.controller';

describe('FinancialInvestigationCasesController tenant boundary', () => {
  const requestedOrgId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const canonicalOrgId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const userId = '111111111111111111111111';

  const context = {
    organizationId: canonicalOrgId,
    userId,
    roles: ['owner'],
  };

  let controller: FinancialInvestigationCasesController;
  let service: any;
  let access: any;

  const request = {
    user: {
      sub: userId,
      email: ' OWNER@EXAMPLE.COM ',
    },
  };

  beforeEach(() => {
    service = {
      list: jest.fn().mockResolvedValue([]),
      get: jest.fn().mockResolvedValue({}),
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      secondReview: jest.fn().mockResolvedValue({}),
      reopen: jest.fn().mockResolvedValue({}),
    };

    access = {
      resolveContext: jest.fn().mockResolvedValue(context),
    };

    controller = new FinancialInvestigationCasesController(service, access);
  });

  it('resolves membership and passes canonical context for all six endpoints', async () => {
    const dto: any = { title: 'Test case' };

    const endpoints = [
      {
        method: 'list',
        invoke: () => controller.list('open', 'high', request, requestedOrgId),
        expected: () => expect(service.list).toHaveBeenCalledWith('open', 'high', context),
      },
      {
        method: 'get',
        invoke: () => controller.get('case-id-1', request, requestedOrgId),
        expected: () => expect(service.get).toHaveBeenCalledWith('case-id-1', context),
      },
      {
        method: 'create',
        invoke: () => controller.create(dto, request, requestedOrgId),
        expected: () => expect(service.create).toHaveBeenCalledWith(dto, 'owner@example.com', context),
      },
      {
        method: 'update',
        invoke: () => controller.update('case-id-1', dto, request, requestedOrgId),
        expected: () => expect(service.update).toHaveBeenCalledWith('case-id-1', dto, 'owner@example.com', context),
      },
      {
        method: 'secondReview',
        invoke: () => controller.secondReview('case-id-1', 'Independent review', request, requestedOrgId),
        expected: () => expect(service.secondReview).toHaveBeenCalledWith('case-id-1', 'owner@example.com', 'Independent review', context),
      },
      {
        method: 'reopen',
        invoke: () => controller.reopen('case-id-1', 'New evidence received', request, requestedOrgId),
        expected: () => expect(service.reopen).toHaveBeenCalledWith('case-id-1', 'owner@example.com', 'New evidence received', context),
      },
    ];

    for (const endpoint of endpoints) {
      jest.clearAllMocks();

      await endpoint.invoke();

      expect(access.resolveContext).toHaveBeenCalledTimes(1);
      expect(access.resolveContext).toHaveBeenCalledWith(userId, requestedOrgId);
      endpoint.expected();
    }
  });

  it('rejects a missing authenticated user ID before service access', async () => {
    await expect(
      controller.list(undefined, undefined, { user: {} }, requestedOrgId),
    ).rejects.toThrow(BadRequestException);

    expect(access.resolveContext).not.toHaveBeenCalled();
    expect(service.list).not.toHaveBeenCalled();
  });

  it('rejects a missing organization header before service access', async () => {
    await expect(
      controller.list(undefined, undefined, request, undefined as any),
    ).rejects.toThrow('Set X-Organization-Id');

    expect(access.resolveContext).not.toHaveBeenCalled();
    expect(service.list).not.toHaveBeenCalled();
  });

  it('does not call the service when membership resolution rejects access', async () => {
    access.resolveContext.mockRejectedValue(new ForbiddenException('Inactive membership'));

    await expect(
      controller.get('case-id-1', request, requestedOrgId),
    ).rejects.toThrow(ForbiddenException);

    expect(service.get).not.toHaveBeenCalled();
  });

  it('normalizes the authenticated actor email before create', async () => {
    await controller.create(
      {} as any,
      { user: { sub: userId, email: '  OWNER@EXAMPLE.COM  ' } },
      requestedOrgId,
    );

    expect(service.create).toHaveBeenCalledWith(
      {},
      'owner@example.com',
      context,
    );
  });

  it.each([
    ['username', { sub: userId, username: '  FIELD.OPERATOR  ' }, 'field.operator'],
    ['subject ID', { sub: '  USER-123  ' }, 'user-123'],
  ])('uses the authenticated %s when email is unavailable', async (_label, identity, expected) => {
    await controller.create(
      {} as any,
      { user: identity },
      requestedOrgId,
    );

    expect(service.create).toHaveBeenCalledWith({}, expected, context);
  });

  it('rejects actor creation when email, username and subject ID are all missing', async () => {
    await expect(
      controller.create(
        {} as any,
        { user: { userId } },
        requestedOrgId,
      ),
    ).rejects.toThrow('Authenticated user identity is missing');

    expect(service.create).not.toHaveBeenCalled();
  });

  // STAGE4AD_ROLE_DENIAL_TEST
  it.each(['manager', 'field_worker', 'viewer', 'unknown_role'])(
    'denies the %s organization role before investigation case service access',
    async (role) => {
      access.resolveContext.mockResolvedValue({
        ...context,
        roles: [role],
      });

      await expect(
        controller.list(undefined, undefined, request, requestedOrgId),
      ).rejects.toThrow(ForbiddenException);

      expect(service.list).not.toHaveBeenCalled();
    },
  );
});

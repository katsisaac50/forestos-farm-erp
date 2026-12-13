import { BadRequestException } from '@nestjs/common';
import { NotificationPoliciesController } from './notification-policies.controller';

describe('NotificationPoliciesController tenant authorization', () => {
  const context = {
    organizationId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    userId: '111111111111111111111111',
    roles: ['owner'],
  };

  let controller: NotificationPoliciesController;
  let service: { evaluate: jest.Mock; list: jest.Mock; create: jest.Mock; update: jest.Mock; history: jest.Mock };
  let organizationAccess: { resolveContext: jest.Mock };

  beforeEach(() => {
    service = {
      evaluate: jest.fn().mockResolvedValue({ mode: 'preview_only' }),
      list: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      history: jest.fn(),
    };

    organizationAccess = {
      resolveContext: jest.fn().mockResolvedValue(context),
    };

    controller = new NotificationPoliciesController(
      service as any,
      organizationAccess as any,
    );
  });

  it('resolves organization membership before evaluating policies', async () => {
    await controller.evaluate(
      {},
      { user: { sub: context.userId, email: ' OWNER@EXAMPLE.COM ' } },
      context.organizationId,
    );

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(
      context.userId,
      context.organizationId,
    );

    expect(service.evaluate).toHaveBeenCalledWith(
      context,
      'owner@example.com',
      true,
    );
  });

  it('rejects a missing authenticated user ID', async () => {
    await expect(
      controller.evaluate(
        {},
        { user: { email: 'owner@example.com' } },
        context.organizationId,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.evaluate).not.toHaveBeenCalled();
  });

  it('rejects a missing organization header', async () => {
    await expect(
      controller.evaluate(
        {},
        { user: { sub: context.userId, email: 'owner@example.com' } },
      ),
    ).rejects.toThrow(BadRequestException);

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.evaluate).not.toHaveBeenCalled();
  });

  it('rejects a missing authenticated email', async () => {
    await expect(
      controller.evaluate(
        {},
        { user: { sub: context.userId } },
        context.organizationId,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.evaluate).not.toHaveBeenCalled();
  });

  it('does not evaluate when membership resolution rejects access', async () => {
    organizationAccess.resolveContext.mockRejectedValue(
      new Error('Organization membership is inactive'),
    );

    await expect(
      controller.evaluate(
        {},
        { user: { sub: context.userId, email: 'owner@example.com' } },
        context.organizationId,
      ),
    ).rejects.toThrow('Organization membership is inactive');

    expect(service.evaluate).not.toHaveBeenCalled();
  });
});
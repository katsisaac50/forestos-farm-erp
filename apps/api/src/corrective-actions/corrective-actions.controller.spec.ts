import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CorrectiveActionsController } from './corrective-actions.controller';

describe('CorrectiveActionsController tenant boundary', () => {
  const service: any = { list: jest.fn(), analytics: jest.fn(), create: jest.fn(), createFromInspection: jest.fn(), update: jest.fn(), review: jest.fn() };
  const access: any = { resolveContext: jest.fn() };
  const context = { organizationId: '64b000000000000000000001', userId: '64b000000000000000000010', roles: ['manager'] };
  const req = { user: { sub: context.userId, email: 'manager@example.test', roles: ['owner'] } };
  let controller: CorrectiveActionsController;
  beforeEach(() => { jest.clearAllMocks(); access.resolveContext.mockResolvedValue(context); controller = new CorrectiveActionsController(service, access); });

  it('fails closed when organisation header is absent', async () => {
    await expect(controller.analytics(req, undefined)).rejects.toBeInstanceOf(BadRequestException);
    expect(access.resolveContext).not.toHaveBeenCalled();
    expect(service.analytics).not.toHaveBeenCalled();
  });
  it('resolves active membership before analytics', async () => {
    await controller.analytics(req, context.organizationId);
    expect(access.resolveContext).toHaveBeenCalledWith(context.userId, context.organizationId);
    expect(service.analytics).toHaveBeenCalledWith(req.user, context);
  });
  it('rejects review based on viewer membership even if JWT says owner', async () => {
    access.resolveContext.mockResolvedValue({ ...context, roles: ['viewer'] });
    await expect(controller.review('64b000000000000000000099', {} as any, req, context.organizationId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.review).not.toHaveBeenCalled();
  });

  it.each(['admin', 'manager'])(
    'rejects %s membership from owner-only corrective-action review',
    async (role) => {
      access.resolveContext.mockResolvedValue({ ...context, roles: [role] });

      await expect(controller.review(
        '64b000000000000000000099',
        {} as any,
        req,
        context.organizationId,
      )).rejects.toBeInstanceOf(ForbiddenException);

      expect(service.review).not.toHaveBeenCalled();
    },
  );
});

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { FieldInspectionsController } from './field-inspections.controller';

describe('FieldInspectionsController tenant boundary', () => {
  const service: any = { list: jest.fn(), create: jest.fn(), submit: jest.fn(), review: jest.fn() };
  const access: any = { resolveContext: jest.fn() };
  let controller: FieldInspectionsController;
  const context = { organizationId: '64b000000000000000000001', userId: '64b000000000000000000010', roles: ['manager'] };
  const req = { user: { sub: context.userId, email: 'manager@example.test', roles: ['owner'] } };
  beforeEach(() => { jest.clearAllMocks(); access.resolveContext.mockResolvedValue(context); controller = new FieldInspectionsController(service, access); });

  it('fails closed when X-Organization-Id is missing', async () => {
    await expect(controller.list(req, undefined)).rejects.toBeInstanceOf(BadRequestException);
    expect(access.resolveContext).not.toHaveBeenCalled();
    expect(service.list).not.toHaveBeenCalled();
  });
  it('resolves membership before listing and passes trusted context', async () => {
    await controller.list(req, context.organizationId);
    expect(access.resolveContext).toHaveBeenCalledWith(context.userId, context.organizationId);
    expect(service.list).toHaveBeenCalledWith(context, req.user);
  });
  it('does not trust JWT owner role when membership role cannot review', async () => {
    access.resolveContext.mockResolvedValue({ ...context, roles: ['viewer'] });
    await expect(controller.review('64b000000000000000000099', { status: 'verified', reviewNote: 'checked' } as any, req, context.organizationId))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(service.review).not.toHaveBeenCalled();
  });

  it.each(['admin', 'manager'])(
    'rejects %s membership from owner-only inspection review',
    async (role) => {
      access.resolveContext.mockResolvedValue({ ...context, roles: [role] });

      await expect(controller.review(
        '64b000000000000000000099',
        { status: 'verified', reviewNote: 'checked' } as any,
        req,
        context.organizationId,
      )).rejects.toBeInstanceOf(ForbiddenException);

      expect(service.review).not.toHaveBeenCalled();
    },
  );
  it('allows a verified viewer member to create an inspection', async () => {
    const viewerContext = { ...context, roles: ['viewer'] };
    access.resolveContext.mockResolvedValue(viewerContext);

    await controller.create({} as any, req, context.organizationId);

    expect(access.resolveContext).toHaveBeenCalledWith(context.userId, context.organizationId);
    expect(service.create).toHaveBeenCalledWith({}, req.user, viewerContext);
  });
});

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { FinancialInvestigationService } from './financial-investigation.service';
import { OrganizationContext } from '../organizations/organization-context';

describe('FinancialInvestigationService tenant isolation', () => {
  const orgA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const orgB = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const investigationId = 'INV-2026-001';

  const context = {
    organizationId: orgA,
    userId: '111111111111111111111111',
    roles: ['owner'],
  } as OrganizationContext;

  const actor = ' OWNER@EXAMPLE.COM ';

  let model: any;
  let audit: any;
  let uow: any;
  let session: any;
  let service: FinancialInvestigationService;

  const validCreateDto = () => ({
    month: '2026-11',
    exceptionType: 'Missing receipt',
    sourceReference: 'TX-001',
    title: 'Review missing receipt',
    description: 'Investigate the missing supporting receipt.',
    priority: 'High',
    assignedTo: 'finance@example.com',
    dueDate: '2026-12-20T00:00:00.000Z',
    evidenceReference: 'DOC-001',
  });

  const makeDocument = (values: any) => {
    const document: any = {
      ...values,
      save: jest.fn().mockResolvedValue(undefined),
      toObject: jest.fn(() => {
        const { save, toObject, ...plain } = document;
        return { ...plain, history: [...(plain.history || [])] };
      }),
    };
    return document;
  };

  beforeEach(() => {
    model = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
    };

    audit = {
      recordForTenant: jest.fn().mockResolvedValue(undefined),
    };

    session = {};

    uow = {
      run: jest.fn(async (work: any) => work(session)),
    };

    service = new FinancialInvestigationService(model, audit, uow);
  });

  it('requires a valid organization context before listing', async () => {
    await expect(
      service.list(undefined, undefined, undefined as any),
    ).rejects.toThrow();

    expect(model.find).not.toHaveBeenCalled();
  });

  it('scopes list filters to the resolved organization', async () => {
    const rows = [{ investigationId }];
    const query: any = {
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(rows),
    };
    model.find.mockReturnValue(query);

    await expect(service.list('2026-11', 'Open', context)).resolves.toBe(rows);

    expect(model.find).toHaveBeenCalledWith({
      organizationId: orgA,
      month: '2026-11',
      status: 'Open',
    });
    expect(query.sort).toHaveBeenCalledWith({
      dueDate: 1,
      createdAt: -1,
    });
    expect(query.limit).toHaveBeenCalledWith(500);
  });

  it('rejects invalid month filters without querying the database', async () => {
    await expect(
      service.list('2026-13', undefined, context),
    ).rejects.toThrow('month must use YYYY-MM format');

    expect(model.find).not.toHaveBeenCalled();
  });

  it('creates a tenant-owned investigation and tenant audit in one session', async () => {
    const created = makeDocument({
      _id: 'mongo-id-1',
      investigationId,
      organizationId: orgA,
      title: 'Review missing receipt',
      month: '2026-11',
      status: 'Open',
      history: [],
    });

    model.create.mockResolvedValue([created]);

    const dto: any = {
      ...validCreateDto(),
      organizationId: orgB,
      tenantId: orgB,
      investigationId: 'SPOOFED-ID',
      status: 'Closed - reviewed',
      history: [{ action: 'SPOOFED' }],
      createdBy: 'attacker@example.com',
    };

    await service.create(dto, actor, context);

    expect(uow.run).toHaveBeenCalledTimes(1);
    expect(model.create).toHaveBeenCalledTimes(1);

    const [documents, options] = model.create.mock.calls[0];
    expect(options).toEqual({ session });
    expect(documents[0]).toMatchObject({
      organizationId: orgA,
      status: 'Open',
      month: '2026-11',
      exceptionType: 'Missing receipt',
      title: 'Review missing receipt',
    });
    expect(documents[0].investigationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(documents[0].tenantId).toBeUndefined();
    expect(documents[0].history).toHaveLength(1);
    expect(documents[0].history[0]).toMatchObject({
      actor: 'owner@example.com',
      action: 'CREATED',
    });

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      {
        tenantId: orgA,
        actorEmail: 'owner@example.com',
      },
      'created',
      'FinancialInvestigation',
      investigationId,
      expect.stringContaining('Opened investigation'),
      expect.objectContaining({ organizationId: orgA }),
      session,
    );
  });

  it('rejects invalid create month before opening a transaction', async () => {
    const dto = { ...validCreateDto(), month: '2026-00' };

    await expect(service.create(dto as any, actor, context))
      .rejects.toThrow('month must use YYYY-MM format');

    expect(uow.run).not.toHaveBeenCalled();
    expect(model.create).not.toHaveBeenCalled();
  });

  it('rejects missing actor email before writing', async () => {
    await expect(
      service.create(validCreateDto() as any, ' ', context),
    ).rejects.toThrow('Authenticated user email is missing');

    expect(uow.run).not.toHaveBeenCalled();
  });

  it('rejects an invalid due date before writing', async () => {
    const dto = { ...validCreateDto(), dueDate: 'not-a-date' };

    await expect(service.create(dto as any, actor, context))
      .rejects.toThrow('Invalid due date');

    expect(uow.run).not.toHaveBeenCalled();
  });

  it('scopes investigation updates by organization and investigation ID', async () => {
    const investigation = makeDocument({
      investigationId,
      organizationId: orgA,
      title: 'Review missing receipt',
      status: 'Open',
      priority: 'High',
      assignedTo: 'finance@example.com',
      dueDate: new Date('2026-12-20T00:00:00.000Z'),
      history: [],
    });

    const query = {
      session: jest.fn().mockResolvedValue(investigation),
    };
    model.findOne.mockReturnValue(query);

    await service.update(
      investigationId,
      { priority: 'Medium' } as any,
      actor,
      context,
    );

    expect(model.findOne).toHaveBeenCalledWith({
      organizationId: orgA,
      investigationId,
    });
    expect(query.session).toHaveBeenCalledWith(session);
    expect(investigation.save).toHaveBeenCalledWith({ session });
    expect(investigation.priority).toBe('Medium');
    expect(investigation.history).toHaveLength(1);
    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: orgA,
        actorEmail: 'owner@example.com',
      }),
      'updated',
      'FinancialInvestigation',
      investigationId,
      expect.any(String),
      expect.objectContaining({ organizationId: orgA }),
      session,
    );
  });

  it('rejects updates when the investigation is not in the active organization', async () => {
    model.findOne.mockReturnValue({
      session: jest.fn().mockResolvedValue(null),
    });

    await expect(
      service.update(investigationId, { priority: 'Low' } as any, actor, context),
    ).rejects.toThrow(NotFoundException);

    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('requires a resolution note before marking an investigation resolved', async () => {
    const investigation = makeDocument({
      investigationId,
      organizationId: orgA,
      title: 'Review missing receipt',
      status: 'Open',
      priority: 'High',
      history: [],
    });

    model.findOne.mockReturnValue({
      session: jest.fn().mockResolvedValue(investigation),
    });

    await expect(
      service.update(
        investigationId,
        { status: 'Resolved' } as any,
        actor,
        context,
      ),
    ).rejects.toThrow('A resolution note is required before marking resolved');

    expect(investigation.save).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('requires a review note before closing an investigation', async () => {
    const investigation = makeDocument({
      investigationId,
      organizationId: orgA,
      title: 'Review missing receipt',
      status: 'Resolved',
      priority: 'High',
      resolutionNote: 'Receipt verified',
      history: [],
    });

    model.findOne.mockReturnValue({
      session: jest.fn().mockResolvedValue(investigation),
    });

    await expect(
      service.update(
        investigationId,
        { status: 'Closed - reviewed' } as any,
        actor,
        context,
      ),
    ).rejects.toThrow('A review note is required before closing');

    expect(investigation.save).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('records resolution history and review metadata for a valid closure', async () => {
    const investigation = makeDocument({
      investigationId,
      organizationId: orgA,
      title: 'Review missing receipt',
      status: 'Resolved',
      priority: 'High',
      resolutionNote: 'Receipt verified',
      history: [],
    });

    model.findOne.mockReturnValue({
      session: jest.fn().mockResolvedValue(investigation),
    });

    await service.update(
      investigationId,
      {
        status: 'Closed - reviewed',
        reviewNote: 'Independent review completed',
        organizationId: orgB,
        tenantId: orgB,
      } as any,
      actor,
      context,
    );

    expect(investigation.status).toBe('Closed - reviewed');
    expect(investigation.reviewedBy).toBe('owner@example.com');
    expect(investigation.reviewedAt).toBeInstanceOf(Date);
    expect(investigation.history[0]).toMatchObject({
      actor: 'owner@example.com',
      action: 'UPDATED',
      reviewNote: 'Independent review completed',
    });
    expect(investigation.organizationId).toBe(orgA);
    expect(investigation.save).toHaveBeenCalledWith({ session });
    expect(audit.recordForTenant).toHaveBeenCalledTimes(1);
  });

  it('propagates audit failure so the UnitOfWork can roll back the create', async () => {
    model.create.mockResolvedValue([
      makeDocument({
        investigationId,
        organizationId: orgA,
        title: 'Review missing receipt',
        toObject: jest.fn(),
      }),
    ]);

    audit.recordForTenant.mockRejectedValue(new Error('Audit storage unavailable'));

    await expect(
      service.create(validCreateDto() as any, actor, context),
    ).rejects.toThrow('Audit storage unavailable');

    expect(uow.run).toHaveBeenCalledTimes(1);
    expect(audit.recordForTenant).toHaveBeenCalledTimes(1);
  });
});
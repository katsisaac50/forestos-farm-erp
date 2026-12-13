import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { FinancialInvestigationCasesService } from './financial-investigation-cases.service';
import { OrganizationContext } from '../organizations/organization-context';

describe('FinancialInvestigationCasesService tenant isolation', () => {
  const orgA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const orgB = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const caseId = 'case-mongo-id-1';

  const context = {
    organizationId: orgA,
    userId: '111111111111111111111111',
    roles: ['owner'],
  } as OrganizationContext;

  const actor = ' OWNER@EXAMPLE.COM ';

  let cases: any;
  let events: any;
  let audit: any;
  let uow: any;
  let session: any;
  let service: FinancialInvestigationCasesService;

  const makeRecord = (overrides: any = {}) => ({
    _id: caseId,
    organizationId: orgA,
    caseCode: 'CASE-001',
    title: 'Missing supporting receipt',
    severity: 'high',
    status: 'open',
    description: 'Investigate the missing supporting receipt.',
    sourceType: 'financial_exception',
    sourceReference: 'EX-001',
    createdBy: 'creator@example.com',
    assignedTo: undefined,
    evidenceReference: undefined,
    resolutionSummary: undefined,
    closeReason: undefined,
    recordVersion: 1,
    secondReviewRequired: true,
    secondReviewedBy: undefined,
    secondReviewedAt: undefined,
    lastUpdatedBy: actor.trim().toLowerCase(),
    save: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  });

  const makeReadQuery = (value: any) => ({
    session: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(value),
  });

  const makeEventQuery = (value: any[]) => ({
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    session: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(value),
  });

  beforeEach(() => {
    cases = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
    };

    events = {
      find: jest.fn(),
      create: jest.fn().mockResolvedValue([]),
    };

    audit = {
      recordForTenant: jest.fn().mockResolvedValue(undefined),
    };

    session = {};

    uow = {
      run: jest.fn(async (work: any) => work(session)),
    };

    service = new FinancialInvestigationCasesService(
      cases,
      events,
      audit,
      uow,
    );
  });

  it('requires a valid organization context before listing', async () => {
    await expect(
      service.list(undefined, undefined, undefined as any),
    ).rejects.toThrow();

    expect(cases.find).not.toHaveBeenCalled();
  });

  it('scopes list queries to the canonical organization and preserves filters', async () => {
    const rows = [{ _id: caseId }];
    const query = {
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(rows),
    };

    cases.find.mockReturnValue(query);

    await expect(service.list('open', 'high', context)).resolves.toBe(rows);

    expect(cases.find).toHaveBeenCalledWith({
      organizationId: orgA,
      status: 'open',
      severity: 'high',
    });
    expect(query.sort).toHaveBeenCalledWith({ updatedAt: -1 });
    expect(query.limit).toHaveBeenCalledWith(500);
  });

  it('rejects invalid status and severity filters before querying', async () => {
    await expect(
      service.list('invalid-status', undefined, context),
    ).rejects.toThrow('Invalid status filter');

    await expect(
      service.list(undefined, 'invalid-severity', context),
    ).rejects.toThrow('Invalid severity filter');

    expect(cases.find).not.toHaveBeenCalled();
  });

  it('loads a case and its events using organization-scoped queries', async () => {
    const record = { _id: caseId, caseCode: 'CASE-001' };
    const caseQuery = makeReadQuery(record);
    const eventRows = [{ eventType: 'created' }];
    const eventQuery = makeEventQuery(eventRows);

    cases.findOne.mockReturnValue(caseQuery);
    events.find.mockReturnValue(eventQuery);

    const result = await service.get(caseId, context);

    expect(cases.findOne).toHaveBeenCalledWith({
      _id: caseId,
      organizationId: orgA,
    });
    expect(events.find).toHaveBeenCalledWith({
      caseId,
      organizationId: orgA,
    });
    expect(eventQuery.sort).toHaveBeenCalledWith({ createdAt: 1 });
    expect(eventQuery.limit).toHaveBeenCalledWith(1000);
    expect(result).toMatchObject({ _id: caseId, events: eventRows });
  });

  it('does not return a case belonging to another organization', async () => {
    cases.findOne.mockReturnValue(makeReadQuery(null));

    await expect(service.get(caseId, context)).rejects.toThrow(NotFoundException);

    expect(cases.findOne).toHaveBeenCalledWith({
      _id: caseId,
      organizationId: orgA,
    });
    expect(events.find).not.toHaveBeenCalled();
  });

  it('creates a tenant-owned case, events and audit in one UnitOfWork session', async () => {
    const created = makeRecord({
      assignedTo: 'finance@example.com',
      toObject: jest.fn(),
    });

    cases.create.mockResolvedValue([created]);

    // The create operation reads the tenant-owned case back before returning.
    cases.findOne.mockReturnValue(makeReadQuery(created));
    events.find.mockReturnValue(makeEventQuery([]));

    await service.create(
      {
        caseCode: ' CASE-001 ',
        title: ' Missing supporting receipt ',
        severity: 'high',
        description: ' Investigate the missing supporting receipt. ',
        sourceType: ' financial_exception ',
        sourceReference: ' EX-001 ',
        assignedTo: ' finance@example.com ',
        organizationId: orgB,
        tenantId: orgB,
        createdBy: 'spoofed@example.com',
      } as any,
      actor,
      context,
    );

    expect(uow.run).toHaveBeenCalledTimes(1);

    const [documents, options] = cases.create.mock.calls[0];
    expect(options).toEqual({ session });
    expect(documents[0]).toMatchObject({
      organizationId: orgA,
      caseCode: 'CASE-001',
      title: 'Missing supporting receipt',
      severity: 'high',
      status: 'open',
      createdBy: 'owner@example.com',
      lastUpdatedBy: 'owner@example.com',
      recordVersion: 1,
      secondReviewRequired: true,
    });
    expect(documents[0].tenantId).toBeUndefined();

    expect(events.create).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          organizationId: orgA,
          caseId,
          caseCode: 'CASE-001',
          eventType: 'created',
          actor: 'owner@example.com',
        }),
        expect.objectContaining({
          organizationId: orgA,
          caseId,
          eventType: 'assigned',
        }),
      ]),
      { session },
    );

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: orgA, actorEmail: 'owner@example.com' },
      'created',
      'financial_investigation_case',
      caseId,
      expect.stringContaining('CASE-001'),
      expect.objectContaining({ organizationId: orgA }),
      session,
    );
  });

  it('rejects a missing actor email before opening a transaction', async () => {
    await expect(
      service.create({} as any, ' ', context),
    ).rejects.toThrow('Authenticated actor email is required.');

    expect(uow.run).not.toHaveBeenCalled();
    expect(cases.create).not.toHaveBeenCalled();
  });

  it('propagates audit failure so the create transaction can roll back', async () => {
    cases.create.mockResolvedValue([makeRecord()]);
    audit.recordForTenant.mockRejectedValue(
      new Error('Audit storage unavailable'),
    );

    await expect(
      service.create(
        {
          caseCode: 'CASE-001',
          title: 'Missing receipt',
          severity: 'medium',
          description: 'Investigate the missing supporting receipt.',
          sourceType: 'financial_exception',
          sourceReference: 'EX-001',
        } as any,
        actor,
        context,
      ),
    ).rejects.toThrow('Audit storage unavailable');

    expect(uow.run).toHaveBeenCalledTimes(1);
    expect(audit.recordForTenant).toHaveBeenCalledTimes(1);
  });

  it('rejects an update when the expected record version is stale', async () => {
    const record = makeRecord({ recordVersion: 3 });

    cases.findOne.mockReturnValue({
      session: jest.fn().mockResolvedValue(record),
    });

    await expect(
      service.update(
        caseId,
        { expectedVersion: 2, note: 'Attempt stale update' } as any,
        actor,
        context,
      ),
    ).rejects.toThrow(ConflictException);

    expect(cases.findOne).toHaveBeenCalledWith({
      _id: caseId,
      organizationId: orgA,
    });
    expect(record.save).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('prevents closing a case before its required independent second review', async () => {
    const record = makeRecord({
      status: 'resolved',
      secondReviewRequired: true,
      secondReviewedBy: undefined,
    });

    cases.findOne.mockReturnValue({
      session: jest.fn().mockResolvedValue(record),
    });

    await expect(
      service.update(
        caseId,
        { status: 'closed', expectedVersion: 1 } as any,
        actor,
        context,
      ),
    ).rejects.toThrow('Independent second review required before closure.');

    expect(record.save).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('does not allow a closed case to be changed through ordinary update', async () => {
    const record = makeRecord({ status: 'closed' });

    cases.findOne.mockReturnValue({
      session: jest.fn().mockResolvedValue(record),
    });

    await expect(
      service.update(
        caseId,
        { status: 'open' } as any,
        actor,
        context,
      ),
    ).rejects.toThrow('Use reopen action for closed cases.');

    expect(record.save).not.toHaveBeenCalled();
  });

  it('preserves an existing close reason when an update supplies whitespace', async () => {
    const record = makeRecord({
      closeReason: 'Previously documented reason',
      secondReviewRequired: false,
    });

    cases.findOne
      .mockReturnValueOnce({
        session: jest.fn().mockResolvedValue(record),
      })
      .mockReturnValueOnce(makeReadQuery({
        _id: caseId,
        organizationId: orgA,
        caseCode: 'CASE-001',
      }));

    events.find.mockReturnValue(makeEventQuery([]));

    await service.update(
      caseId,
      { note: 'Update note', closeReason: '   ' } as any,
      actor,
      context,
    );

    expect(record.closeReason).toBe('Previously documented reason');
    expect(record.save).toHaveBeenCalledWith({ session });
    expect(audit.recordForTenant).toHaveBeenCalledTimes(1);
  });

  it('requires a different user to perform an independent second review', async () => {
    const record = makeRecord({
      createdBy: 'owner@example.com',
      secondReviewRequired: true,
    });

    cases.findOne.mockReturnValue({
      session: jest.fn().mockResolvedValue(record),
    });

    await expect(
      service.secondReview(caseId, ' OWNER@EXAMPLE.COM ', 'Independent review', context),
    ).rejects.toThrow('Creator cannot independently review own case.');

    expect(record.save).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('records an independent second review atomically', async () => {
    const record = makeRecord({
      createdBy: 'creator@example.com',
      secondReviewRequired: true,
    });

    cases.findOne
      .mockReturnValueOnce({
        session: jest.fn().mockResolvedValue(record),
      })
      .mockReturnValueOnce(makeReadQuery({
        _id: caseId,
        organizationId: orgA,
        caseCode: 'CASE-001',
      }));

    events.find.mockReturnValue(makeEventQuery([]));

    const result = await service.secondReview(
      caseId,
      ' reviewer@example.com ',
      'Independent review completed',
      context,
    );

    expect(record.secondReviewedBy).toBe('reviewer@example.com');
    expect(record.secondReviewedAt).toBeInstanceOf(Date);
    expect(record.recordVersion).toBe(2);
    expect(record.save).toHaveBeenCalledWith({ session });

    expect(events.create).toHaveBeenCalledWith(
      [expect.objectContaining({
        organizationId: orgA,
        caseId,
        eventType: 'second_reviewed',
        actor: 'reviewer@example.com',
        reason: 'Independent review completed',
      })],
      { session },
    );

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: orgA }),
      'second_reviewed',
      'financial_investigation_case',
      caseId,
      expect.any(String),
      expect.objectContaining({ organizationId: orgA }),
      session,
    );

    expect(result).toMatchObject({ _id: caseId, events: [] });
  });

  it('rejects a second review without a reason before opening a transaction', async () => {
    await expect(
      service.secondReview(caseId, actor, '   ', context),
    ).rejects.toThrow('Second-review reason required.');

    expect(uow.run).not.toHaveBeenCalled();
  });

  it('reopens a resolved case and records the event and audit atomically', async () => {
    const record = makeRecord({
      status: 'closed',
      secondReviewedBy: 'reviewer@example.com',
      secondReviewedAt: new Date('2026-12-01T10:00:00Z'),
    });

    cases.findOne
      .mockReturnValueOnce({
        session: jest.fn().mockResolvedValue(record),
      })
      .mockReturnValueOnce(makeReadQuery({
        _id: caseId,
        organizationId: orgA,
        caseCode: 'CASE-001',
      }));

    events.find.mockReturnValue(makeEventQuery([]));

    await service.reopen(
      caseId,
      ' manager@example.com ',
      'New supporting evidence received',
      context,
    );

    expect(record.status).toBe('open');
    expect(record.secondReviewedBy).toBeUndefined();
    expect(record.secondReviewedAt).toBeUndefined();
    expect(record.recordVersion).toBe(2);
    expect(record.lastUpdatedBy).toBe('manager@example.com');
    expect(record.save).toHaveBeenCalledWith({ session });

    expect(events.create).toHaveBeenCalledWith(
      [expect.objectContaining({
        organizationId: orgA,
        caseId,
        eventType: 'reopened',
        actor: 'manager@example.com',
        reason: 'New supporting evidence received',
        previousValue: 'closed',
        newValue: 'open',
      })],
      { session },
    );

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: orgA }),
      'reopened',
      'financial_investigation_case',
      caseId,
      expect.any(String),
      expect.objectContaining({
        organizationId: orgA,
        previousStatus: 'closed',
      }),
      session,
    );
  });

  it('rejects reopening a case that is neither resolved nor closed', async () => {
    const record = makeRecord({ status: 'under_investigation' });

    cases.findOne.mockReturnValue({
      session: jest.fn().mockResolvedValue(record),
    });

    await expect(
      service.reopen(caseId, actor, 'Reopen reason', context),
    ).rejects.toThrow('Only resolved/closed cases can be reopened.');

    expect(record.save).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('rejects reopening without a reason before opening a transaction', async () => {
    await expect(
      service.reopen(caseId, actor, '  ', context),
    ).rejects.toThrow('Reopen reason required.');

    expect(uow.run).not.toHaveBeenCalled();
  });
});
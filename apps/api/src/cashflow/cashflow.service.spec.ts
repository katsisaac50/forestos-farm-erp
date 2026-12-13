import { BadRequestException } from '@nestjs/common';
import { CashflowService } from './cashflow.service';
import { OrganizationContext } from '../organizations/organization-context';

describe('CashflowService tenant isolation', () => {
  const orgA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const orgB = 'bbbbbbbbbbbbbbbbbbbbbbbb';

  const ctx = {
    organizationId: orgA,
    userId: '111111111111111111111111',
    roles: ['owner'],
  } as OrganizationContext;

  const user = { email: ' OWNER@EXAMPLE.COM ' };

  let positions: any;
  let plans: any;
  let decisions: any;
  let audit: any;
  let uow: any;
  let session: any;
  let service: CashflowService;

  const query = (value: any) => {
    const q: any = {
      sort: jest.fn(() => q),
      limit: jest.fn(() => q),
      session: jest.fn(() => q),
      lean: jest.fn().mockResolvedValue(value),
    };
    return q;
  };

  beforeEach(() => {
    positions = {
      find: jest.fn(),
      create: jest.fn(),
    };

    plans = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
    };

    decisions = {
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

    service = new CashflowService(
      positions,
      plans,
      decisions,
      audit,
      uow,
    );
  });

  it('scopes cash position listing to the resolved organization', async () => {
    const rows = [{ _id: 'position-1' }];
    const q = query(rows);
    positions.find.mockReturnValue(q);

    await expect(service.listPositions(ctx)).resolves.toBe(rows);

    expect(positions.find).toHaveBeenCalledWith({ organizationId: orgA });
    expect(q.sort).toHaveBeenCalledWith({
      asOfDate: -1,
      createdAt: -1,
    });
  });

  it('scopes cashflow plan listing to the resolved organization', async () => {
    const rows = [{ _id: 'plan-1' }];
    const q = query(rows);
    plans.find.mockReturnValue(q);

    await expect(service.listPlans(ctx)).resolves.toBe(rows);

    expect(plans.find).toHaveBeenCalledWith({ organizationId: orgA });
    expect(q.sort).toHaveBeenCalledWith({ periodStart: 1 });
  });

  it('scopes capital decision listing to the resolved organization', async () => {
    const rows = [{ _id: 'decision-1' }];
    const q = query(rows);
    decisions.find.mockReturnValue(q);

    await expect(service.listDecisions(ctx)).resolves.toBe(rows);

    expect(decisions.find).toHaveBeenCalledWith({ organizationId: orgA });
    expect(q.sort).toHaveBeenCalledWith({ decisionDate: -1 });
  });

  it('scopes all three dashboard reads to the resolved organization', async () => {
    const positionRows = [{ _id: 'position-1', openingCashUgx: 100000 }];
    const planRows = [
      { category: 'inflow', status: 'planned', plannedAmountUgx: 50000 },
      { category: 'outflow', status: 'planned', plannedAmountUgx: 10000 },
    ];
    const decisionRows = [
      { status: 'draft', proposedAmountUgx: 15000 },
    ];

    const positionQuery = query(positionRows);
    const planQuery = query(planRows);
    const decisionQuery = query(decisionRows);

    positions.find.mockReturnValue(positionQuery);
    plans.find.mockReturnValue(planQuery);
    decisions.find.mockReturnValue(decisionQuery);

    const result = await service.dashboard(ctx);

    expect(positions.find).toHaveBeenCalledWith({ organizationId: orgA });
    expect(plans.find).toHaveBeenCalledWith({ organizationId: orgA });
    expect(decisions.find).toHaveBeenCalledWith({ organizationId: orgA });

    expect(positionQuery.limit).toHaveBeenCalledWith(1);
    expect(result.latestCashPosition).toBe(positionRows[0]);
    expect(result.totals.plannedInflowsUgx).toBe(50000);
    expect(result.totals.plannedOutflowsUgx).toBe(10000);
    expect(result.capitalDecisionSummary.draftOrApprovedCount).toBe(1);
    expect(result.capitalDecisionSummary.proposedAmountUgx).toBe(15000);
  });

  it('rejects a missing organization context before querying', async () => {
    await expect(
      service.listPositions(undefined as any),
    ).rejects.toThrow();

    expect(positions.find).not.toHaveBeenCalled();
  });

  it('creates a cash position with trusted tenant and actor values and same-session audit', async () => {
    const row = {
      _id: 'position-1',
      asOfDate: '2026-12-01',
    };

    positions.create.mockResolvedValue([row]);

    await expect(service.createPosition({
      asOfDate: '2026-12-01',
      openingCashUgx: '125000',
      note: 'Verified cash snapshot',
      organizationId: orgB,
      tenantId: orgB,
      recordedBy: 'attacker@example.com',
      createdBy: 'attacker@example.com',
      unexpected: 'not allowed',
    }, user, ctx)).resolves.toBe(row);

    expect(uow.run).toHaveBeenCalledTimes(1);

    expect(positions.create).toHaveBeenCalledWith([
      {
        asOfDate: '2026-12-01',
        openingCashUgx: 125000,
        note: 'Verified cash snapshot',
        organizationId: orgA,
        recordedBy: 'owner@example.com',
      },
    ], { session });

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: orgA, actorEmail: 'owner@example.com' },
      'created',
      'cash_position',
      'position-1',
      expect.any(String),
      { organizationId: orgA },
      session,
    );
  });

  it('rejects a cash position without a valid non-negative amount', async () => {
    await expect(service.createPosition({
      asOfDate: '2026-12-01',
      openingCashUgx: -1,
      note: 'Invalid amount',
    }, user, ctx)).rejects.toThrow(BadRequestException);

    expect(uow.run).not.toHaveBeenCalled();
    expect(positions.create).not.toHaveBeenCalled();
  });

  it('creates a cashflow plan with tenant ownership and same-session audit', async () => {
    const row = {
      _id: 'plan-1',
      planCode: 'PLAN-001',
    };

    plans.findOne.mockReturnValue(query(null));
    plans.create.mockResolvedValue([row]);

    await expect(service.createPlan({
      planCode: ' PLAN-001 ',
      title: 'Eucalyptus operating costs',
      periodStart: '2027-01-01',
      periodEnd: '2027-03-31',
      category: 'outflow',
      plannedAmountUgx: '250000',
      confidence: 'medium',
      note: 'Quarterly plan',
      organizationId: orgB,
      tenantId: orgB,
      createdBy: 'attacker@example.com',
      unexpected: 'not allowed',
    }, user, ctx)).resolves.toBe(row);

    expect(uow.run).toHaveBeenCalledTimes(1);

    expect(plans.findOne).toHaveBeenCalledWith({
      planCode: 'PLAN-001',
      organizationId: orgA,
    });

    expect(plans.create).toHaveBeenCalledWith([
      expect.objectContaining({
        planCode: 'PLAN-001',
        organizationId: orgA,
        plannedAmountUgx: 250000,
        createdBy: 'owner@example.com',
      }),
    ], { session });

    const document = plans.create.mock.calls[0][0][0];
    expect(document.organizationId).not.toBe(orgB);
    expect(document.createdBy).not.toBe('attacker@example.com');
    expect(document.unexpected).toBeUndefined();
    expect(document.tenantId).toBeUndefined();

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: orgA, actorEmail: 'owner@example.com' },
      'created',
      'cashflow_plan',
      'plan-1',
      expect.any(String),
      { organizationId: orgA },
      session,
    );
  });

  it('rejects a duplicate plan code within the active organization', async () => {
    const q = query({ _id: 'existing-plan' });
    plans.findOne.mockReturnValue(q);

    await expect(service.createPlan({
      planCode: 'PLAN-001',
      title: 'Plan',
      periodStart: '2027-01-01',
      periodEnd: '2027-01-31',
      category: 'outflow',
      plannedAmountUgx: 1000,
    }, user, ctx)).rejects.toThrow('Plan code already exists.');

    expect(plans.create).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
    expect(q.session).toHaveBeenCalledWith(session);
  });

  it('rejects a plan whose end date precedes its start date', async () => {
    await expect(service.createPlan({
      planCode: 'PLAN-002',
      title: 'Invalid period',
      periodStart: '2027-02-01',
      periodEnd: '2027-01-01',
      category: 'outflow',
      plannedAmountUgx: 1000,
    }, user, ctx)).rejects.toThrow(BadRequestException);

    expect(uow.run).not.toHaveBeenCalled();
  });

  it('creates a capital decision with tenant ownership and same-session audit', async () => {
    const row = {
      _id: 'decision-1',
      decisionCode: 'DEC-001',
      toObject: () => ({
        _id: 'decision-1',
        decisionCode: 'DEC-001',
        organizationId: orgA,
      }),
    };

    decisions.findOne.mockReturnValue(query(null));
    decisions.create.mockResolvedValue([row]);

    const result = await service.createDecision({
      decisionCode: ' DEC-001 ',
      decisionDate: '2026-12-01',
      purpose: 'Plantation investment',
      destination: 'eucalyptus',
      proposedAmountUgx: '50000',
      protectedReserveUgx: '10000',
      cashAvailableUgx: '100000',
      otherCommittedUgx: '15000',
      rationale: 'Approved planning scenario',
      status: 'draft',
      organizationId: orgB,
      tenantId: orgB,
      recordedBy: 'attacker@example.com',
      createdBy: 'attacker@example.com',
      unexpected: 'not allowed',
    }, user, ctx);

    expect(uow.run).toHaveBeenCalledTimes(1);

    expect(decisions.findOne).toHaveBeenCalledWith({
      decisionCode: 'DEC-001',
      organizationId: orgA,
    });

    expect(decisions.create).toHaveBeenCalledWith([
      expect.objectContaining({
        decisionCode: 'DEC-001',
        organizationId: orgA,
        proposedAmountUgx: 50000,
        protectedReserveUgx: 10000,
        cashAvailableUgx: 100000,
        otherCommittedUgx: 15000,
        recordedBy: 'owner@example.com',
        status: 'draft',
      }),
    ], { session });

    const document = decisions.create.mock.calls[0][0][0];
    expect(document.organizationId).not.toBe(orgB);
    expect(document.recordedBy).not.toBe('attacker@example.com');
    expect(document.unexpected).toBeUndefined();
    expect(document.tenantId).toBeUndefined();

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: orgA, actorEmail: 'owner@example.com' },
      'created',
      'capital_decision',
      'decision-1',
      expect.any(String),
      {
        organizationId: orgA,
        investableCashAtEntryUgx: 75000,
        proposedAmountUgx: 50000,
      },
      session,
    );

    expect(result.investableCashAtEntryUgx).toBe(75000);
    expect(result.withinEnteredCashLimit).toBe(true);
  });

  it('rejects a duplicate capital decision code within the active organization', async () => {
    const q = query({ _id: 'existing-decision' });
    decisions.findOne.mockReturnValue(q);

    await expect(service.createDecision({
      decisionCode: 'DEC-001',
      decisionDate: '2026-12-01',
      purpose: 'Investment',
      destination: 'eucalyptus',
      proposedAmountUgx: 100,
      protectedReserveUgx: 0,
      cashAvailableUgx: 1000,
      otherCommittedUgx: 0,
      rationale: 'Test',
    }, user, ctx)).rejects.toThrow('Decision code already exists.');

    expect(decisions.create).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
    expect(q.session).toHaveBeenCalledWith(session);
  });

  it('rejects a capital decision with a negative amount', async () => {
    await expect(service.createDecision({
      decisionCode: 'DEC-002',
      decisionDate: '2026-12-01',
      purpose: 'Investment',
      destination: 'eucalyptus',
      proposedAmountUgx: -1,
      protectedReserveUgx: 0,
      cashAvailableUgx: 1000,
      otherCommittedUgx: 0,
      rationale: 'Invalid amount',
    }, user, ctx)).rejects.toThrow(BadRequestException);

    expect(uow.run).not.toHaveBeenCalled();
    expect(decisions.create).not.toHaveBeenCalled();
  });

  it('rejects creation when the authenticated actor email is missing', async () => {
    await expect(service.createPosition({
      asOfDate: '2026-12-01',
      openingCashUgx: 1000,
      note: 'Test',
    }, {}, ctx)).rejects.toThrow('Authenticated user email is missing');

    expect(uow.run).not.toHaveBeenCalled();
    expect(positions.create).not.toHaveBeenCalled();
  });

  it('propagates cash position audit failure to the transaction boundary', async () => {
    positions.create.mockResolvedValue([
      { _id: 'position-audit-failure', asOfDate: '2026-12-01' },
    ]);

    audit.recordForTenant.mockRejectedValue(
      new Error('Simulated audit failure'),
    );

    await expect(service.createPosition({
      asOfDate: '2026-12-01',
      openingCashUgx: 1000,
      note: 'Test',
    }, user, ctx)).rejects.toThrow('Simulated audit failure');

    expect(positions.create).toHaveBeenCalledWith(
      expect.any(Array),
      { session },
    );

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.any(Object),
      'created',
      'cash_position',
      'position-audit-failure',
      expect.any(String),
      expect.any(Object),
      session,
    );
  });

  it('propagates cashflow plan audit failure to the transaction boundary', async () => {
    plans.findOne.mockReturnValue(query(null));
    plans.create.mockResolvedValue([
      { _id: 'plan-audit-failure', planCode: 'PLAN-FAIL' },
    ]);

    audit.recordForTenant.mockRejectedValue(
      new Error('Simulated audit failure'),
    );

    await expect(service.createPlan({
      planCode: 'PLAN-FAIL',
      title: 'Test plan',
      periodStart: '2027-01-01',
      periodEnd: '2027-01-31',
      category: 'outflow',
      plannedAmountUgx: 1000,
    }, user, ctx)).rejects.toThrow('Simulated audit failure');

    expect(plans.create).toHaveBeenCalledWith(
      expect.any(Array),
      { session },
    );

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.any(Object),
      'created',
      'cashflow_plan',
      'plan-audit-failure',
      expect.any(String),
      expect.any(Object),
      session,
    );
  });

  it('propagates capital decision audit failure to the transaction boundary', async () => {
    decisions.findOne.mockReturnValue(query(null));
    decisions.create.mockResolvedValue([{
      _id: 'decision-audit-failure',
      decisionCode: 'DEC-FAIL',
      toObject: () => ({ _id: 'decision-audit-failure' }),
    }]);

    audit.recordForTenant.mockRejectedValue(
      new Error('Simulated audit failure'),
    );

    await expect(service.createDecision({
      decisionCode: 'DEC-FAIL',
      decisionDate: '2026-12-01',
      purpose: 'Investment',
      destination: 'eucalyptus',
      proposedAmountUgx: 100,
      protectedReserveUgx: 0,
      cashAvailableUgx: 1000,
      otherCommittedUgx: 0,
      rationale: 'Test',
    }, user, ctx)).rejects.toThrow('Simulated audit failure');

    expect(decisions.create).toHaveBeenCalledWith(
      expect.any(Array),
      { session },
    );

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.any(Object),
      'created',
      'capital_decision',
      'decision-audit-failure',
      expect.any(String),
      expect.any(Object),
      session,
    );
  });
});
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { InvestmentService } from './investment.service';
import { OrganizationContext } from '../organizations/organization-context';

describe('InvestmentService tenant isolation', () => {
  const orgA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const orgB = 'bbbbbbbbbbbbbbbbbbbbbbbb';

  const ctx = {
    organizationId: orgA,
    userId: '111111111111111111111111',
    roles: ['owner'],
  } as OrganizationContext;

  const user = { email: ' OWNER@EXAMPLE.COM ' };

  let scenarios: any;
  let decisions: any;
  let audit: any;
  let service: InvestmentService;

  const query = (value: any) => {
    const q: any = {
      sort: jest.fn(() => q),
      lean: jest.fn().mockResolvedValue(value),
    };
    return q;
  };

  beforeEach(() => {
    scenarios = {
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

    service = new InvestmentService(scenarios, decisions, audit);
  });

  it('scopes dashboard scenario and decision reads to the active organization', async () => {
    const scenarioRows = [
      {
        _id: 'scenario-a',
        organizationId: orgA,
        status: 'approved',
        horizonYears: 1,
        initialInvestmentUgx: 100,
        annualOperatingCostUgx: 10,
        annualRevenueUgx: 200,
      },
    ];
    const decisionRows = [{ _id: 'decision-a', organizationId: orgA }];

    const scenarioQuery = query(scenarioRows);
    const decisionQuery = query(decisionRows);

    scenarios.find.mockReturnValue(scenarioQuery);
    decisions.find.mockReturnValue(decisionQuery);

    const result = await service.dashboard(ctx);

    expect(scenarios.find).toHaveBeenCalledWith({ organizationId: orgA });
    expect(decisions.find).toHaveBeenCalledWith({ organizationId: orgA });
    expect(result.scenarios).toHaveLength(1);
    expect(result.decisions).toBe(decisionRows);
    expect(result.summary.scenarioCount).toBe(1);
    expect(result.summary.approvedScenarioCount).toBe(1);
  });

  it('scopes scenario listing and preserves the investment calculation outputs', async () => {
    const rows = [{
      _id: 'scenario-a',
      organizationId: orgA,
      horizonYears: 2,
      initialInvestmentUgx: 1000,
      annualOperatingCostUgx: 300,
      annualRevenueUgx: 800,
      annualRevenueGrowthPct: 0,
      annualCostGrowthPct: 0,
      discountRatePct: 10,
      contingencyPct: 10,
      residualValueUgx: 0,
    }];

    const q = query(rows);
    scenarios.find.mockReturnValue(q);

    const result = await service.listScenarios(ctx);

    expect(scenarios.find).toHaveBeenCalledWith({ organizationId: orgA });
    expect(result).toHaveLength(1);

    const analysis = result[0].analysis;
    expect(analysis.years).toBe(2);
    expect(analysis.initialInvestmentWithContingencyUgx).toBe(1100);
    expect(analysis.totalRevenueIncludingResidualUgx).toBe(1600);
    expect(analysis.totalOperatingCostsUgx).toBe(600);
    expect(analysis.totalCostsIncludingInitialUgx).toBe(1700);
    expect(analysis.cumulativeNetCashflowUgx).toBe(-100);
    expect(analysis.npvUgx).toBe(-232);
    expect(analysis.paybackYear).toBeNull();
    expect(analysis.discountedBenefitCostRatio).toBe(0.857);
  });

  it('creates a scenario using trusted tenant and authenticated actor values', async () => {
    const row: any = {
      _id: 'scenario-new',
      scenarioCode: 'EUC-001',
      businessLine: 'eucalyptus',
      toObject: () => ({
        _id: 'scenario-new',
        scenarioCode: 'EUC-001',
        organizationId: orgA,
      }),
    };

    scenarios.findOne.mockReturnValue(query(null));
    scenarios.create.mockResolvedValue(row);

    await service.createScenario({
      scenarioCode: ' EUC-001 ',
      name: 'Eucalyptus expansion',
      businessLine: 'eucalyptus',
      startDate: '2027-01-01',
      horizonYears: 5,
      initialInvestmentUgx: 1000000,
      annualOperatingCostUgx: 100000,
      annualRevenueUgx: 300000,
      annualRevenueGrowthPct: 5,
      annualCostGrowthPct: 3,
      discountRatePct: 10,
      contingencyPct: 10,
      organizationId: orgB,
      createdBy: 'attacker@example.com',
    }, user, ctx);

    expect(scenarios.findOne).toHaveBeenCalledWith({
      scenarioCode: 'EUC-001',
      organizationId: orgA,
    });

    expect(scenarios.create).toHaveBeenCalledWith(
      expect.objectContaining({
        scenarioCode: 'EUC-001',
        organizationId: orgA,
        createdBy: 'owner@example.com',
        status: 'draft',
      }),
    );

    const created = scenarios.create.mock.calls[0][0];
    expect(created.organizationId).not.toBe(orgB);
    expect(created.createdBy).not.toBe('attacker@example.com');

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: orgA, actorEmail: 'owner@example.com' },
      'created',
      'investment_scenario',
      'scenario-new',
      expect.any(String),
      { businessLine: 'eucalyptus' },
    );
  });

  it('rejects a duplicate scenario code within the active organization', async () => {
    scenarios.findOne.mockReturnValue(query({ _id: 'existing' }));

    await expect(service.createScenario({
      scenarioCode: 'EUC-001',
      name: 'Duplicate',
      businessLine: 'eucalyptus',
      startDate: '2027-01-01',
      horizonYears: 5,
      initialInvestmentUgx: 1000,
      annualOperatingCostUgx: 100,
      annualRevenueUgx: 200,
      annualRevenueGrowthPct: 0,
      annualCostGrowthPct: 0,
      discountRatePct: 0,
      contingencyPct: 0,
    }, user, ctx)).rejects.toThrow(BadRequestException);

    expect(scenarios.create).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('returns not found when updating a scenario outside the active organization', async () => {
    scenarios.findOne.mockResolvedValue(null);

    await expect(service.updateStatus(
      'foreign-scenario',
      { status: 'approved' },
      user,
      ctx,
    )).rejects.toThrow(NotFoundException);

    expect(scenarios.findOne).toHaveBeenCalledWith({
      _id: 'foreign-scenario',
      organizationId: orgA,
    });

    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('updates status only after finding the scenario inside the active organization', async () => {
    const row: any = {
      _id: 'scenario-a',
      scenarioCode: 'EUC-001',
      status: 'draft',
      save: jest.fn().mockResolvedValue(undefined),
      toObject: () => ({
        _id: 'scenario-a',
        scenarioCode: 'EUC-001',
        status: 'reviewed',
      }),
    };

    scenarios.findOne.mockResolvedValue(row);

    const result = await service.updateStatus(
      'scenario-a',
      { status: 'reviewed' },
      user,
      ctx,
    );

    expect(scenarios.findOne).toHaveBeenCalledWith({
      _id: 'scenario-a',
      organizationId: orgA,
    });
    expect(row.status).toBe('reviewed');
    expect(row.save).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('reviewed');

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: orgA, actorEmail: 'owner@example.com' },
      'updated',
      'investment_scenario',
      'scenario-a',
      expect.any(String),
    );
  });

  it('rejects a decision referencing a scenario in another organization', async () => {
    scenarios.findOne.mockReturnValue(query(null));

    await expect(service.createDecision({
      decisionCode: 'DEC-001',
      scenarioId: 'foreign-scenario',
      decisionDate: '2026-12-12',
      decision: 'approved',
      rationale: 'Test decision',
    }, user, ctx)).rejects.toThrow(BadRequestException);

    expect(scenarios.findOne).toHaveBeenCalledWith({
      _id: 'foreign-scenario',
      organizationId: orgA,
    });

    expect(decisions.create).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('creates a decision with the trusted organization and actor identity', async () => {
    const scenarioQuery = query({
      _id: 'scenario-a',
      organizationId: orgA,
    });

    const duplicateQuery = query(null);

    scenarios.findOne.mockReturnValue(scenarioQuery);
    decisions.findOne.mockReturnValue(duplicateQuery);

    const row = {
      _id: 'decision-new',
      decisionCode: 'DEC-001',
      organizationId: orgA,
      scenarioId: 'scenario-a',
      decision: 'approved',
    };

    decisions.create.mockResolvedValue(row);

    await service.createDecision({
      decisionCode: ' DEC-001 ',
      scenarioId: 'scenario-a',
      decisionDate: '2026-12-12',
      decision: 'approved',
      rationale: 'Investment review completed',
      organizationId: orgB,
      recordedBy: 'attacker@example.com',
    }, user, ctx);

    expect(decisions.findOne).toHaveBeenCalledWith({
      decisionCode: 'DEC-001',
      organizationId: orgA,
    });

    expect(decisions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        decisionCode: 'DEC-001',
        organizationId: orgA,
        scenarioId: 'scenario-a',
        recordedBy: 'owner@example.com',
      }),
    );

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: orgA, actorEmail: 'owner@example.com' },
      'created',
      'investment_decision',
      'decision-new',
      expect.any(String),
      { scenarioId: 'scenario-a', decision: 'approved' },
    );
  });

  it('fails closed when organization context is missing', async () => {
    await expect(
      service.listScenarios(undefined as any),
    ).rejects.toThrow();

    expect(scenarios.find).not.toHaveBeenCalled();
  });

  it('rejects writes when the authenticated actor email is missing', async () => {
    await expect(service.createScenario({
      scenarioCode: 'EUC-002',
      name: 'Test',
      businessLine: 'eucalyptus',
      startDate: '2027-01-01',
      horizonYears: 1,
      initialInvestmentUgx: 100,
      annualOperatingCostUgx: 10,
      annualRevenueUgx: 20,
      annualRevenueGrowthPct: 0,
      annualCostGrowthPct: 0,
      discountRatePct: 0,
      contingencyPct: 0,
    }, {}, ctx)).rejects.toThrow(BadRequestException);

    expect(scenarios.create).not.toHaveBeenCalled();
  });

  it('handles a concurrent scenario duplicate-key error', async () => {
    scenarios.findOne.mockReturnValue(query(null));
    scenarios.create.mockRejectedValue({ code: 11000 });

    await expect(service.createScenario({
      scenarioCode: 'EUC-003',
      name: 'Concurrent duplicate',
      businessLine: 'eucalyptus',
      startDate: '2027-01-01',
      horizonYears: 1,
      initialInvestmentUgx: 100,
      annualOperatingCostUgx: 10,
      annualRevenueUgx: 20,
      annualRevenueGrowthPct: 0,
      annualCostGrowthPct: 0,
      discountRatePct: 0,
      contingencyPct: 0,
    }, user, ctx)).rejects.toThrow(ConflictException);

    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('handles a concurrent decision duplicate-key error', async () => {
    scenarios.findOne.mockReturnValue(query({
      _id: 'scenario-a',
      organizationId: orgA,
    }));
    decisions.findOne.mockReturnValue(query(null));
    decisions.create.mockRejectedValue({ code: 11000 });

    await expect(service.createDecision({
      decisionCode: 'DEC-003',
      scenarioId: 'scenario-a',
      decisionDate: '2026-12-12',
      decision: 'approved',
      rationale: 'Concurrent duplicate test',
    }, user, ctx)).rejects.toThrow(ConflictException);

    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });});
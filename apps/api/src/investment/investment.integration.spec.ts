import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, createConnection } from 'mongoose';

import { InvestmentService } from './investment.service';
import {
  InvestmentScenario,
  InvestmentScenarioSchema,
  InvestmentDecision,
  InvestmentDecisionSchema,
} from './investment.schema';
import { OrganizationContext } from '../organizations/organization-context';

describe('InvestmentService MongoDB tenant integration', () => {
  const orgA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const orgB = 'bbbbbbbbbbbbbbbbbbbbbbbb';

  const user = { email: 'owner@example.com' };

  let mongo: MongoMemoryReplSet;
  let connection: Connection;

  let scenarios: Model<InvestmentScenario>;
  let decisions: Model<InvestmentDecision>;

  let audit: {
    recordForTenant: jest.Mock;
  };

  let service: InvestmentService;

  const context = (organizationId: string): OrganizationContext =>
    ({
      organizationId,
      userId: '111111111111111111111111',
      roles: ['owner'],
    }) as OrganizationContext;

  const scenarioDto = (scenarioCode: string) => ({
    scenarioCode,
    name: `Investment scenario ${scenarioCode}`,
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
    residualValueUgx: 100000,
  });

  const decisionDto = (decisionCode: string, scenarioId: string) => ({
    decisionCode,
    scenarioId,
    decisionDate: '2027-01-01',
    decision: 'approved',
    rationale: 'Investment review completed',
    conditions: 'Subject to periodic review',
  });

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({
      replSet: {
        count: 1,
      },
    });

    connection = await createConnection(mongo.getUri()).asPromise();

    scenarios = connection.model<InvestmentScenario>(
      InvestmentScenario.name,
      InvestmentScenarioSchema,
    );

    decisions = connection.model<InvestmentDecision>(
      InvestmentDecision.name,
      InvestmentDecisionSchema,
    );

    // The production schemas intentionally disable automatic index creation.
    // Create the declared indexes explicitly in this disposable test database.
    await scenarios.createIndexes();
    await decisions.createIndexes();

    audit = {
      recordForTenant: jest.fn().mockResolvedValue(undefined),
    };

    service = new InvestmentService(
      scenarios,
      decisions,
      audit as any,
    );
  }, 60000);

  beforeEach(async () => {
    await scenarios.deleteMany({});
    await decisions.deleteMany({});
    audit.recordForTenant.mockClear();
  });

  afterAll(async () => {
    if (connection) {
      await connection.close();
    }

    if (mongo) {
      await mongo.stop();
    }
  }, 60000);

  it('allows the same scenario code in two different organizations', async () => {
    const rowA = await service.createScenario(
      scenarioDto('EUC-SHARED-001'),
      user,
      context(orgA),
    );

    const rowB = await service.createScenario(
      scenarioDto('EUC-SHARED-001'),
      user,
      context(orgB),
    );

    expect(String(rowA.organizationId)).toBe(orgA);
    expect(String(rowB.organizationId)).toBe(orgB);

    expect(
      await scenarios.countDocuments({
        organizationId: orgA,
        scenarioCode: 'EUC-SHARED-001',
      }),
    ).toBe(1);

    expect(
      await scenarios.countDocuments({
        organizationId: orgB,
        scenarioCode: 'EUC-SHARED-001',
      }),
    ).toBe(1);
  });

  it('enforces scenario code uniqueness inside one organization at MongoDB level', async () => {
    await service.createScenario(
      scenarioDto('EUC-DUP-001'),
      user,
      context(orgA),
    );

    await expect(
      scenarios.create({
        ...scenarioDto('EUC-DUP-001'),
        organizationId: orgA,
        createdBy: user.email,
      }),
    ).rejects.toMatchObject({
      code: 11000,
    });
  });

  it('allows the same decision code in two different organizations', async () => {
    const scenarioA = await service.createScenario(
      scenarioDto('EUC-DECISION-A'),
      user,
      context(orgA),
    );

    const scenarioB = await service.createScenario(
      scenarioDto('EUC-DECISION-B'),
      user,
      context(orgB),
    );

    const decisionA = await service.createDecision(
      decisionDto('DEC-SHARED-001', String(scenarioA._id)),
      user,
      context(orgA),
    );

    const decisionB = await service.createDecision(
      decisionDto('DEC-SHARED-001', String(scenarioB._id)),
      user,
      context(orgB),
    );

    expect(String(decisionA.organizationId)).toBe(orgA);
    expect(String(decisionB.organizationId)).toBe(orgB);

    expect(
      await decisions.countDocuments({
        organizationId: orgA,
        decisionCode: 'DEC-SHARED-001',
      }),
    ).toBe(1);

    expect(
      await decisions.countDocuments({
        organizationId: orgB,
        decisionCode: 'DEC-SHARED-001',
      }),
    ).toBe(1);
  });

  it('enforces decision code uniqueness inside one organization at MongoDB level', async () => {
    const scenario = await service.createScenario(
      scenarioDto('EUC-DECISION-DUP'),
      user,
      context(orgA),
    );

    await service.createDecision(
      decisionDto('DEC-DUP-001', String(scenario._id)),
      user,
      context(orgA),
    );

    await expect(
      decisions.create({
        ...decisionDto('DEC-DUP-001', String(scenario._id)),
        organizationId: orgA,
        recordedBy: user.email,
      }),
    ).rejects.toMatchObject({
      code: 11000,
    });
  });

  it('returns only the active organization records in lists and dashboard', async () => {
    await service.createScenario(
      scenarioDto('EUC-ORG-A'),
      user,
      context(orgA),
    );

    await service.createScenario(
      scenarioDto('EUC-ORG-B'),
      user,
      context(orgB),
    );

    const listA = await service.listScenarios(context(orgA));
    const listB = await service.listScenarios(context(orgB));

    expect(listA).toHaveLength(1);
    expect(listB).toHaveLength(1);

    expect(listA[0].scenarioCode).toBe('EUC-ORG-A');
    expect(listB[0].scenarioCode).toBe('EUC-ORG-B');

    const dashboardA = await service.dashboard(context(orgA));
    const dashboardB = await service.dashboard(context(orgB));

    expect(dashboardA.scenarios).toHaveLength(1);
    expect(dashboardB.scenarios).toHaveLength(1);

    expect(dashboardA.scenarios[0].scenarioCode).toBe('EUC-ORG-A');
    expect(dashboardB.scenarios[0].scenarioCode).toBe('EUC-ORG-B');
  });

  it('prevents one organization from updating another organization scenario', async () => {
    const foreignScenario = await service.createScenario(
      scenarioDto('EUC-FOREIGN-UPDATE'),
      user,
      context(orgB),
    );

    await expect(
      service.updateStatus(
        String(foreignScenario._id),
        { status: 'approved' },
        user,
        context(orgA),
      ),
    ).rejects.toThrow(NotFoundException);

    const unchanged = await scenarios.findById(foreignScenario._id).lean();

    expect(unchanged?.status).toBe('draft');
  });

  it('prevents a decision from referencing another organization scenario', async () => {
    const foreignScenario = await service.createScenario(
      scenarioDto('EUC-FOREIGN-REFERENCE'),
      user,
      context(orgB),
    );

    await expect(
      service.createDecision(
        decisionDto('DEC-FOREIGN-REFERENCE', String(foreignScenario._id)),
        user,
        context(orgA),
      ),
    ).rejects.toThrow(BadRequestException);

    expect(
      await decisions.countDocuments({
        organizationId: orgA,
        decisionCode: 'DEC-FOREIGN-REFERENCE',
      }),
    ).toBe(0);
  });

  it('maps a MongoDB duplicate-key race to a conflict response', async () => {
    const originalCreate = scenarios.create.bind(scenarios);

    const duplicateError = Object.assign(
      new Error('Duplicate key'),
      { code: 11000 },
    );

    jest.spyOn(scenarios, 'create').mockRejectedValueOnce(duplicateError);

    await expect(
      service.createScenario(
        scenarioDto('EUC-RACE-001'),
        user,
        context(orgA),
      ),
    ).rejects.toThrow(ConflictException);

    expect(audit.recordForTenant).not.toHaveBeenCalled();

    jest.restoreAllMocks();

    expect(typeof originalCreate).toBe('function');
  });

  it('has the required tenant-scoped unique MongoDB indexes', async () => {
    const scenarioIndexes = await scenarios.collection.listIndexes().toArray();
    const decisionIndexes = await decisions.collection.listIndexes().toArray();

    const scenarioIndex = scenarioIndexes.find(
      (index) => index.name === 'organizationId_1_scenarioCode_1',
    );

    const decisionIndex = decisionIndexes.find(
      (index) => index.name === 'organizationId_1_decisionCode_1',
    );

    expect(scenarioIndex).toBeDefined();
    expect(scenarioIndex?.unique).toBe(true);

    expect(decisionIndex).toBeDefined();
    expect(decisionIndex?.unique).toBe(true);
  });
});

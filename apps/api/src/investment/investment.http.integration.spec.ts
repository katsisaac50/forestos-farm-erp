import { APP_GUARD } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { MongooseModule, getModelToken } from '@nestjs/mongoose';
import { INestApplication } from '@nestjs/common';
import { Model } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

import { AuthGuard } from '../auth/roles.guard';
import { User, UserSchema } from '../auth/user.schema';

import { Organization, OrganizationSchema } from '../organizations/organization.schema';
import {
  OrganizationMembership,
  OrganizationMembershipSchema,
} from '../organizations/organization-membership.schema';
import { OrganizationAccessService } from '../organizations/organization-access.service';

import { AuditEvent, AuditEventSchema } from '../audit/audit.schema';
import { AuditService } from '../audit/audit.service';

import {
  InvestmentScenario,
  InvestmentScenarioSchema,
  InvestmentDecision,
  InvestmentDecisionSchema,
} from './investment.schema';

import { InvestmentController } from './investment.controller';
import { InvestmentService } from './investment.service';

const TEST_JWT_SECRET =
  'H18-R9-disposable-integration-test-secret-2026';

describe('Investment HTTP integration security', () => {
  let mongo: MongoMemoryReplSet;
  let moduleRef: TestingModule;
  let app: INestApplication;
  let jwt: JwtService;
  let baseUrl: string;

  let users: Model<User>;
  let organizations: Model<Organization>;
  let memberships: Model<OrganizationMembership>;
  let scenarios: Model<InvestmentScenario>;
  let decisions: Model<InvestmentDecision>;
  let audits: Model<AuditEvent>;

  let actorSequence = 0;

  const scenarioPayload = (code: string) => ({
    scenarioCode: code,
    name: `HTTP integration ${code}`,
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

  async function createActor(
    membershipRole: string,
    options: {
      accountActive?: boolean;
      organizationStatus?: string;
      membershipStatus?: string;
      accountRole?: string;
    } = {},
  ) {
    actorSequence++;

    const email = `h18r9-actor-${actorSequence}@example.test`;

    const user = await users.create({
      email,
      passwordHash: 'disposable-test-hash',
      role: options.accountRole || 'field_worker',
      active: options.accountActive !== false,
    });

    const organization = await organizations.create({
      slug: `h18r9-org-${actorSequence}`,
      name: `H18-R9 Test Organization ${actorSequence}`,
      status: options.organizationStatus || 'active',
      createdBy: String(user._id),
    });

    await memberships.create({
      userId: String(user._id),
      organizationId: String(organization._id),
      role: membershipRole,
      status: options.membershipStatus || 'active',
      addedBy: String(user._id),
    });

    // Deliberately include forged role/email claims.
    // The real AuthGuard must replace them with database identity.
    const token = jwt.sign({
      sub: String(user._id),
      role: 'owner',
      email: 'forged-identity@example.test',
    });

    return { user, organization, token, email };
  }

  async function callApi(
    path: string,
    options: {
      actor?: any;
      organizationId?: string;
      method?: string;
      body?: any;
      invalidToken?: boolean;
    } = {},
  ) {
    const headers: Record<string, string> = {};

    if (options.actor) {
      headers.Authorization = options.invalidToken
        ? 'Bearer invalid.invalid.invalid'
        : `Bearer ${options.actor.token}`;
    }

    if (options.organizationId) {
      headers['X-Organization-Id'] = options.organizationId;
    }

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const response = await fetch(`${baseUrl}/api${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body === undefined
        ? undefined
        : JSON.stringify(options.body),
    });

    const raw = await response.text();

    let data: any = null;
    try {
      data = raw ? JSON.parse(raw) : null;
    } catch {
      data = raw;
    }

    return {
      status: response.status,
      body: data,
    };
  }

  async function createScenarioThroughApi(
    actor: any,
    code: string,
  ) {
    return callApi('/investment/scenarios', {
      actor,
      organizationId: String(actor.organization._id),
      method: 'POST',
      body: scenarioPayload(code),
    });
  }

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
    });

    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongo.getUri()),

        MongooseModule.forFeature([
          { name: User.name, schema: UserSchema },
          { name: Organization.name, schema: OrganizationSchema },
          {
            name: OrganizationMembership.name,
            schema: OrganizationMembershipSchema,
          },
          { name: AuditEvent.name, schema: AuditEventSchema },
          {
            name: InvestmentScenario.name,
            schema: InvestmentScenarioSchema,
          },
          {
            name: InvestmentDecision.name,
            schema: InvestmentDecisionSchema,
          },
        ]),

        JwtModule.register({
          secret: TEST_JWT_SECRET,
          signOptions: { expiresIn: '8h' },
        }),
      ],
      controllers: [InvestmentController],
      providers: [
        InvestmentService,
        OrganizationAccessService,
        AuditService,
        {
          provide: APP_GUARD,
          useClass: AuthGuard,
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');

    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();

    jwt = moduleRef.get(JwtService);

    users = moduleRef.get(getModelToken(User.name));
    organizations = moduleRef.get(getModelToken(Organization.name));
    memberships = moduleRef.get(getModelToken(OrganizationMembership.name));
    scenarios = moduleRef.get(getModelToken(InvestmentScenario.name));
    decisions = moduleRef.get(getModelToken(InvestmentDecision.name));
    audits = moduleRef.get(getModelToken(AuditEvent.name));
  }, 60000);

  beforeEach(async () => {
    await Promise.all([
      users.deleteMany({}),
      organizations.deleteMany({}),
      memberships.deleteMany({}),
      scenarios.deleteMany({}),
      decisions.deleteMany({}),
      audits.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }

    if (mongo) {
      await mongo.stop();
    }
  }, 60000);

  it('rejects requests without a bearer token', async () => {
    const response = await callApi('/investment/scenarios');

    expect(response.status).toBe(401);
  });

  it('rejects invalid bearer tokens', async () => {
    const response = await callApi('/investment/scenarios', {
      invalidToken: true,
    });

    expect(response.status).toBe(401);
  });

  it('rejects inactive database accounts even with a valid JWT', async () => {
    const actor = await createActor('finance', {
      accountActive: false,
    });

    const response = await callApi('/investment/scenarios', {
      actor,
      organizationId: String(actor.organization._id),
    });

    expect(response.status).toBe(401);
  });

  it.each(['owner', 'admin', 'finance'])(
    'allows active %s organisation membership through real HTTP',
    async (role) => {
      const actor = await createActor(role);

      const response = await callApi('/investment/scenarios', {
        actor,
        organizationId: String(actor.organization._id),
      });

      expect(response.status).toBe(200);
      expect(response.body).toEqual([]);
    },
  );

  it.each(['manager', 'field_worker', 'viewer'])(
    'denies %s organisation membership even when the JWT claims owner',
    async (role) => {
      const actor = await createActor(role, {
        accountRole: 'owner',
      });

      const response = await callApi('/investment/scenarios', {
        actor,
        organizationId: String(actor.organization._id),
      });

      expect(response.status).toBe(403);
    },
  );

  it('rejects suspended organisation memberships', async () => {
    const actor = await createActor('finance', {
      membershipStatus: 'suspended',
    });

    const response = await callApi('/investment/scenarios', {
      actor,
      organizationId: String(actor.organization._id),
    });

    expect(response.status).toBe(403);
  });

  it('rejects suspended organisations', async () => {
    const actor = await createActor('finance', {
      organizationStatus: 'suspended',
    });

    const response = await callApi('/investment/scenarios', {
      actor,
      organizationId: String(actor.organization._id),
    });

    expect(response.status).toBe(404);
  });

  it('requires an organisation selector header', async () => {
    const actor = await createActor('finance');

    const response = await callApi('/investment/scenarios', {
      actor,
    });

    expect(response.status).toBe(400);
  });

  it('rejects a user selecting an organisation without membership', async () => {
    const actorA = await createActor('finance');
    const actorB = await createActor('finance');

    const response = await callApi('/investment/scenarios', {
      actor: actorA,
      organizationId: String(actorB.organization._id),
    });

    expect(response.status).toBe(403);
  });

  it('ignores forged organisation and creator fields in scenario creation', async () => {
    const actorA = await createActor('finance');
    const actorB = await createActor('finance');

    const payload = {
      ...scenarioPayload('H18R9-SPOOF-001'),
      organizationId: String(actorB.organization._id),
      createdBy: 'forged-creator@example.test',
    };

    const response = await callApi('/investment/scenarios', {
      actor: actorA,
      organizationId: String(actorA.organization._id),
      method: 'POST',
      body: payload,
    });

    expect(response.status).toBe(201);
    expect(response.body.organizationId).toBe(String(actorA.organization._id));
    expect(response.body.createdBy).toBe(actorA.email);

    const stored = await scenarios.findOne({
      scenarioCode: 'H18R9-SPOOF-001',
    }).lean();

    expect(String(stored?.organizationId)).toBe(String(actorA.organization._id));
    expect(stored?.createdBy).toBe(actorA.email);
  });

  it('returns only the selected organisation scenarios over HTTP', async () => {
    const actorA = await createActor('finance');
    const actorB = await createActor('finance');

    const createdA = await createScenarioThroughApi(actorA, 'H18R9-ORG-A');
    const createdB = await createScenarioThroughApi(actorB, 'H18R9-ORG-B');

    expect(createdA.status).toBe(201);
    expect(createdB.status).toBe(201);

    const responseA = await callApi('/investment/scenarios', {
      actor: actorA,
      organizationId: String(actorA.organization._id),
    });

    const responseB = await callApi('/investment/scenarios', {
      actor: actorB,
      organizationId: String(actorB.organization._id),
    });

    expect(responseA.status).toBe(200);
    expect(responseB.status).toBe(200);

    expect(responseA.body.map((row: any) => row.scenarioCode))
      .toEqual(['H18R9-ORG-A']);

    expect(responseB.body.map((row: any) => row.scenarioCode))
      .toEqual(['H18R9-ORG-B']);
  });

  it('prevents cross-organisation scenario status updates over HTTP', async () => {
    const actorA = await createActor('finance');
    const actorB = await createActor('finance');

    const created = await createScenarioThroughApi(actorB, 'H18R9-FOREIGN-UPDATE');

    expect(created.status).toBe(201);

    const foreignId = String(created.body._id);

    const response = await callApi(
      `/investment/scenarios/${foreignId}/status`,
      {
        actor: actorA,
        organizationId: String(actorA.organization._id),
        method: 'PATCH',
        body: { status: 'approved' },
      },
    );

    expect(response.status).toBe(404);

    const unchanged = await scenarios.findById(foreignId).lean();

    expect(unchanged?.status).toBe('draft');
  });

  it('prevents decisions referencing another organisation scenario', async () => {
    const actorA = await createActor('finance');
    const actorB = await createActor('finance');

    const created = await createScenarioThroughApi(actorB, 'H18R9-FOREIGN-REFERENCE');

    expect(created.status).toBe(201);

    const response = await callApi('/investment/decisions', {
      actor: actorA,
      organizationId: String(actorA.organization._id),
      method: 'POST',
      body: {
        decisionCode: 'H18R9-FOREIGN-DECISION',
        scenarioId: String(created.body._id),
        decisionDate: '2027-01-01',
        decision: 'approved',
        rationale: 'Cross-organisation reference test',
      },
    });

    expect(response.status).toBe(400);

    expect(await decisions.countDocuments({
      decisionCode: 'H18R9-FOREIGN-DECISION',
    })).toBe(0);
  });

  it('persists audit attribution from authenticated database identity and tenant', async () => {
    const actor = await createActor('finance');

    const response = await createScenarioThroughApi(
      actor,
      'H18R9-AUDIT-001',
    );

    expect(response.status).toBe(201);

    const event = await audits.findOne({
      entityType: 'investment_scenario',
      entityId: String(response.body._id),
    }).lean();

    expect(event).toBeTruthy();
    expect(event?.tenantId).toBe(String(actor.organization._id));
    expect(event?.actorEmail).toBe(actor.email);
    expect(event?.actorEmail).not.toBe('forged-identity@example.test');
  });
});

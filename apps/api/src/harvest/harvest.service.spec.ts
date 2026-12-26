import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { HarvestService } from './harvest.service';
import { OrganizationContext } from '../organizations/organization-context';

describe('HarvestService tenant isolation', () => {
  const orgA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const orgB = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const ctx = {
    organizationId: orgA,
    userId: '111111111111111111111111',
    roles: ['owner'],
  } as OrganizationContext;
  const user = { email: ' OWNER@EXAMPLE.COM ' };

  let plans: any;
  let quotes: any;
  let costs: any;
  let audit: any;
  let uow: any;
  let session: any;
  let service: HarvestService;
  let plantations: any;

  const query = (value: any) => {
    const q: any = {
      sort: jest.fn(() => q),
      session: jest.fn(() => q),
      lean: jest.fn().mockResolvedValue(value),
    };
    return q;
  };

  beforeEach(() => {
    plantations = {
      findOne: jest.fn().mockReturnValue(
        query({ _id: 'plantation-1', blockId: 'BLK-001' }),
      ),
    };
    plans = {
      find: jest.fn(),
      findOne: jest.fn(),
      findOneAndUpdate: jest.fn(),
      create: jest.fn(),
    };
    quotes = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
    };
    costs = {
      find: jest.fn(),
      create: jest.fn(),
    };
    audit = { recordForTenant: jest.fn().mockResolvedValue(undefined) };
    session = {};
    uow = { run: jest.fn(async (work: any) => work(session)) };

    service = new HarvestService(
      plans,
      quotes,
      costs,
      plantations,
      audit,
      uow,
    );
    plans.findOne.mockReturnValue(
      query({
              _id: 'plan-1',
              organizationId: orgA,
              blockId: 'BLK-001',
            }),
    );
  });

  it('scopes plan listing to the resolved organisation', async () => {
    const rows = [{ _id: 'p1' }];
    const q = query(rows);
    plans.find.mockReturnValue(q);

    await expect(service.listPlans(ctx)).resolves.toBe(rows);
    expect(plans.find).toHaveBeenCalledWith({ organizationId: orgA });
    expect(q.sort).toHaveBeenCalledWith({ proposedStartDate: 1 });
  });

  it('scopes quote listing to the resolved organisation', async () => {
    const rows = [{ _id: 'q1' }];
    const q = query(rows);
    quotes.find.mockReturnValue(q);

    await expect(service.listQuotes(ctx)).resolves.toBe(rows);
    expect(quotes.find).toHaveBeenCalledWith({ organizationId: orgA });
    expect(q.sort).toHaveBeenCalledWith({ quoteDate: -1 });
  });

  it('scopes cost listing and optional plan filter to the resolved organisation', async () => {
    const rows = [{ _id: 'c1' }];
    const q = query(rows);
    costs.find.mockReturnValue(q);

    await expect(service.listCosts('plan-1', ctx)).resolves.toBe(rows);
    expect(costs.find).toHaveBeenCalledWith({
      planId: 'plan-1',
      organizationId: orgA,
    });
    expect(q.sort).toHaveBeenCalledWith({ date: -1 });
  });

  it('creates a plan and audit event inside the same tenant-scoped transaction', async () => {
    const row = {
      _id: 'plan-1',
      planName: 'North Block Harvest',
      blockId: 'BLK-001',
    };
    plans.create.mockResolvedValue([row]);

    await expect(service.createPlan({
      planName: 'North Block Harvest',
      blockId: 'BLK-001',
      proposedStartDate: '2027-01-01',
      organizationId: orgB,
      createdBy: 'attacker@example.com',
    }, user, ctx)).resolves.toBe(row);

    expect(uow.run).toHaveBeenCalledTimes(1);

    expect(plans.create).toHaveBeenCalledWith([
      expect.objectContaining({
        organizationId: orgA,
        createdBy: 'owner@example.com',
        planName: 'North Block Harvest',
      }),
    ], { session });

    const document = plans.create.mock.calls[0][0][0];
    expect(document.organizationId).not.toBe(orgB);
    expect(document.createdBy).not.toBe('attacker@example.com');

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: orgA, actorEmail: 'owner@example.com' },
      'created',
      'harvest_plan',
      'plan-1',
      expect.any(String),
      { organizationId: orgA },
      session,
    );
  });

  it('propagates plan creation audit failure so the transaction cannot commit a plan alone', async () => {
    plans.create.mockResolvedValue([
      { _id: 'plan-audit-failure', planName: 'Plan' },
    ]);

    audit.recordForTenant.mockRejectedValue(
      new Error('Simulated audit failure'),
    );

    await expect(service.createPlan({
      planName: 'Plan',
      blockId: 'BLK-001',
      proposedStartDate: '2027-01-01',
    }, user, ctx)).rejects.toThrow('Simulated audit failure');

    expect(uow.run).toHaveBeenCalledTimes(1);

    expect(plans.create).toHaveBeenCalledWith(
      expect.any(Array),
      { session },
    );

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.any(Object),
      'created',
      'harvest_plan',
      'plan-audit-failure',
      expect.any(String),
      expect.any(Object),
      session,
    );
  });

  it('rejects plan creation without the required authenticated actor email', async () => {
    await expect(service.createPlan({
      planName: 'Plan',
      blockId: 'BLK-001',
      proposedStartDate: '2027-01-01',
    }, {}, ctx)).rejects.toThrow(BadRequestException);

    expect(plans.create).not.toHaveBeenCalled();
  });

  it('updates a plan inside the same tenant-scoped transaction as its audit event', async () => {
    const row = { _id: 'plan-1', planName: 'Updated plan' };
    const q = query(row);
    plans.findOneAndUpdate.mockReturnValue(q);

    await expect(service.updatePlan('plan-1', {
      planName: 'Updated plan',
      organizationId: orgB,
      createdBy: 'attacker@example.com',
    }, user, ctx)).resolves.toBe(row);

    expect(uow.run).toHaveBeenCalledTimes(1);

    expect(plans.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'plan-1', organizationId: orgA, blockId: 'BLK-001' },
      { planName: 'Updated plan' },
      { new: true, runValidators: true, session },
    );

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: orgA, actorEmail: 'owner@example.com' },
      'updated',
      'harvest_plan',
      'plan-1',
      expect.any(String),
      expect.any(Object),
      session,
    );
  });

  it('returns not found when updating a plan outside the active organisation', async () => {
  plans.findOne.mockReturnValue(query(null));

  await expect(service.updatePlan('foreign-plan', {
    planName: 'Attempted update',
  }, user, ctx)).rejects.toThrow(NotFoundException);

  expect(uow.run).toHaveBeenCalledTimes(1);

  expect(plans.findOne).toHaveBeenCalledWith({
    _id: 'foreign-plan',
    organizationId: orgA,
  });

  expect(plans.findOneAndUpdate).not.toHaveBeenCalled();
  expect(audit.recordForTenant).not.toHaveBeenCalled();
});

  it('propagates plan update audit failure so the transaction cannot commit the update alone', async () => {
    const row = { _id: 'plan-1', planName: 'Updated plan' };
    plans.findOneAndUpdate.mockReturnValue(query(row));

    audit.recordForTenant.mockRejectedValue(
      new Error('Simulated audit failure'),
    );

    await expect(service.updatePlan('plan-1', {
      planName: 'Updated plan',
    }, user, ctx)).rejects.toThrow('Simulated audit failure');

    expect(uow.run).toHaveBeenCalledTimes(1);

    expect(plans.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'plan-1', organizationId: orgA, blockId: 'BLK-001' },
      { planName: 'Updated plan' },
      { new: true, runValidators: true, session },
    );

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.any(Object),
      'updated',
      'harvest_plan',
      'plan-1',
      expect.any(String),
      expect.any(Object),
      session,
    );
  });

  it('rejects a cost referencing a plan outside the active organisation', async () => {
    plans.findOne.mockReturnValue(query(null));

    await expect(service.createCost({
      planId: 'foreign-plan',
      category: 'Transport',
      amountUgx: 100000,
      date: '2026-12-01',
    }, user, ctx)).rejects.toThrow(NotFoundException);

    expect(plans.findOne).toHaveBeenCalledWith({
      _id: 'foreign-plan',
      organizationId: orgA,
    });
    expect(costs.create).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('creates the cost and audit event inside the same tenant-scoped transaction', async () => {
    const planQuery = query({ _id: 'plan-1' });
    plans.findOne.mockReturnValue(planQuery);

    const row = { _id: 'cost-1', amountUgx: 125000 };
    costs.create.mockResolvedValue([row]);

    await expect(service.createCost({
      planId: 'plan-1',
      category: 'Transport',
      amountUgx: '125000',
      date: '2026-12-01',
      organizationId: orgB,
      createdBy: 'attacker@example.com',
    }, user, ctx)).resolves.toBe(row);

    expect(uow.run).toHaveBeenCalledTimes(1);
    expect(plans.findOne).toHaveBeenCalledWith({
      _id: 'plan-1',
      organizationId: orgA,
    });
    expect(planQuery.session).toHaveBeenCalledWith(session);

    expect(costs.create).toHaveBeenCalledWith([
      expect.objectContaining({
        planId: 'plan-1',
        organizationId: orgA,
        createdBy: 'owner@example.com',
        amountUgx: 125000,
      }),
    ], { session });

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: orgA, actorEmail: 'owner@example.com' },
      'created',
      'harvest_cost',
      'cost-1',
      'Recorded Transport planning cost',
      {
        organizationId: orgA,
        planId: 'plan-1',
        amountUgx: 125000,
      },
      session,
    );
  });

  it('propagates audit failure so the transaction cannot commit a cost alone', async () => {
    plans.findOne.mockReturnValue(query({ _id: 'plan-1' }));
    costs.create.mockResolvedValue([{ _id: 'cost-audit-failure' }]);
    audit.recordForTenant.mockRejectedValue(new Error('Simulated audit failure'));

    await expect(service.createCost({
      planId: 'plan-1',
      category: 'Transport',
      amountUgx: 125000,
      date: '2026-12-01',
    }, user, ctx)).rejects.toThrow('Simulated audit failure');

    expect(costs.create).toHaveBeenCalledTimes(1);
    expect(audit.recordForTenant).toHaveBeenCalledTimes(1);
    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.any(Object),
      'created',
      'harvest_cost',
      'cost-audit-failure',
      expect.any(String),
      expect.any(Object),
      session,
    );
  });

  it('creates a timber quote and audit event inside the same tenant-scoped transaction', async () => {
    const row = { _id: 'quote-1', buyerName: 'Buyer A' };
    quotes.create.mockResolvedValue([row]);

    await expect(service.createQuote({
      buyerName: 'Buyer A',
      productSpecification: 'GU7 sawlogs',
      unit: 'm3',
      quoteDate: '2026-12-01',
      pricePerUnit: '90000',
      organizationId: orgB,
      createdBy: 'attacker@example.com',
    }, user, ctx)).resolves.toBe(row);

    expect(uow.run).toHaveBeenCalledTimes(1);

    expect(quotes.create).toHaveBeenCalledWith([
      expect.objectContaining({
        organizationId: orgA,
        createdBy: 'owner@example.com',
        pricePerUnit: 90000,
      }),
    ], { session });

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: orgA, actorEmail: 'owner@example.com' },
      'created',
      'timber_quote',
      'quote-1',
      expect.any(String),
      { organizationId: orgA },
      session,
    );
  });

  it('propagates quote creation audit failure so the transaction cannot commit a quote alone', async () => {
    quotes.create.mockResolvedValue([
      { _id: 'quote-audit-failure', buyerName: 'Buyer A' },
    ]);

    audit.recordForTenant.mockRejectedValue(
      new Error('Simulated audit failure'),
    );

    await expect(service.createQuote({
      buyerName: 'Buyer A',
      productSpecification: 'GU7 sawlogs',
      unit: 'm3',
      quoteDate: '2026-12-01',
      pricePerUnit: '90000',
    }, user, ctx)).rejects.toThrow('Simulated audit failure');

    expect(uow.run).toHaveBeenCalledTimes(1);

    expect(quotes.create).toHaveBeenCalledWith(
      expect.any(Array),
      { session },
    );

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.any(Object),
      'created',
      'timber_quote',
      'quote-audit-failure',
      expect.any(String),
      expect.any(Object),
      session,
    );
  });

  it('scopes scenario plan, costs and quote lookups to the active organisation', async () => {
    const plan = {
      _id: 'plan-1',
      planName: 'North Block',
      blockId: 'BLK-001',
      status: 'planned',
      readinessStatus: 'not_ready',
      expectedVolume: 10,
      volumeUnit: 'm3',
    };
    const quote = {
      _id: 'quote-1',
      buyerName: 'Buyer A',
      unit: 'm3',
      pricePerUnit: 90000,
      quoteDate: '2026-12-01',
    };
    const costRows = [{ category: 'Transport', amountUgx: 100000 }];

    plans.findOne.mockReturnValue(query(plan));
    costs.find.mockReturnValue(query(costRows));
    quotes.findOne.mockReturnValue(query(quote));

    const result = await service.scenario('plan-1', 'quote-1', ctx);

    expect(plans.findOne).toHaveBeenCalledWith({
      _id: 'plan-1',
      organizationId: orgA,
    });
    expect(costs.find).toHaveBeenCalledWith({
      planId: 'plan-1',
      organizationId: orgA,
    });
    expect(quotes.findOne).toHaveBeenCalledWith({
      _id: 'quote-1',
      organizationId: orgA,
    });
    expect(result.grossProceedsUgx).toBe(900000);
    expect(result.plannedCostsUgx).toBe(100000);
    expect(result.estimatedMarginUgx).toBe(800000);
  });

  it('does not retrieve scenario costs or quotes when the plan is outside the organisation', async () => {
    plans.findOne.mockReturnValue(query(null));

    await expect(service.scenario('foreign-plan', 'foreign-quote', ctx))
      .rejects.toThrow(NotFoundException);

    expect(plans.findOne).toHaveBeenCalledWith({
      _id: 'foreign-plan',
      organizationId: orgA,
    });
    expect(costs.find).not.toHaveBeenCalled();
    expect(quotes.findOne).not.toHaveBeenCalled();
  });

  it('rejects scenario quote lookup when the quote is outside the organisation', async () => {
    plans.findOne.mockReturnValue(query({
      _id: 'plan-1',
      planName: 'North Block',
      blockId: 'BLK-001',
      expectedVolume: 10,
      volumeUnit: 'm3',
    }));
    costs.find.mockReturnValue(query([]));
    quotes.findOne.mockReturnValue(query(null));

    await expect(service.scenario('plan-1', 'foreign-quote', ctx))
      .rejects.toThrow(NotFoundException);

    expect(quotes.findOne).toHaveBeenCalledWith({
      _id: 'foreign-quote',
      organizationId: orgA,
    });
  });

  it('fails closed when organization context is missing', () => {
    expect(() => service.listPlans(undefined as any)).toThrow();
  });

  it('rejects harvest plan creation when the block does not exist in the organisation', async () => {
  plantations.findOne.mockReturnValue(query(null));

  await expect(service.createPlan({
    planName: 'Invalid block plan',
    blockId: 'BLK-999',
    proposedStartDate: '2027-01-01',
  }, user, ctx)).rejects.toThrow(NotFoundException);

  expect(plans.create).not.toHaveBeenCalled();
  expect(audit.recordForTenant).not.toHaveBeenCalled();
});

it('rejects ordinary updates that attempt to change the canonical block', async () => {
  plans.findOne.mockReturnValue(
    query({ _id: 'plan-1', blockId: 'BLK-001' }),
  );

  await expect(service.updatePlan('plan-1', {
    blockId: 'BLK-002',
  }, user, ctx)).rejects.toThrow(ConflictException);

  expect(plans.findOneAndUpdate).not.toHaveBeenCalled();
  expect(audit.recordForTenant).not.toHaveBeenCalled();
});

it('allows an unchanged block ID while updating other plan fields', async () => {
  plans.findOne.mockReturnValue(
    query({ _id: 'plan-1', blockId: 'BLK-001' }),
  );

  const row = {
    _id: 'plan-1',
    blockId: 'BLK-001',
    planName: 'Updated plan',
  };

  plans.findOneAndUpdate.mockReturnValue(query(row));

  await expect(service.updatePlan('plan-1', {
    blockId: 'BLK-001',
    planName: 'Updated plan',
  }, user, ctx)).resolves.toBe(row);

  expect(plans.findOneAndUpdate).toHaveBeenCalledWith(
    {
      _id: 'plan-1',
      organizationId: orgA,
      blockId: 'BLK-001',
    },
    { planName: 'Updated plan' },
    { new: true, runValidators: true, session },
  );
});
});

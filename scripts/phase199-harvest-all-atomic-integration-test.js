#!/usr/bin/env node
'use strict';

const assert = require('assert');
const crypto = require('crypto');

const EXPECTED_DB = 'forestos_harvest_all_atomic_test_20261204';
const REJECTED_ENTITY_TYPES = [
  'harvest_plan',
  'timber_quote',
  'harvest_cost',
];

async function expectAuditRejection(label, work) {
  let failure;

  try {
    await work();
  } catch (error) {
    failure = error;
  }

  assert.ok(failure, `${label}: operation must fail after audit rejection`);

  assert.equal(
    failure.code,
    121,
    `${label}: expected MongoDB validation error 121; received ${failure.code}: ${failure.message}`
  );

  console.log(`PASS ${label}: audit storage rejected with MongoDB code 121`);
}

async function main() {
  const uri = process.env.FORESTOS_TEST_MONGODB_URI || '';
  const dbName = process.env.FORESTOS_TEST_DATABASE_NAME || '';

  if (
    !uri ||
    dbName !== EXPECTED_DB ||
    process.env.FORESTOS_TEST_ALLOW_WRITES !== 'YES'
  ) {
    console.log('SKIP: exact test database, URI, and explicit write opt-in are required.');
    console.log('No database was modified.');
    return;
  }

  let parsed;

  try {
    parsed = new URL(uri);
  } catch {
    throw new Error('Test MongoDB URI is not a valid URL.');
  }

  if (parsed.protocol !== 'mongodb:') {
    throw new Error('Only a standard local mongodb:// URI is permitted.');
  }

  if (!['127.0.0.1', 'localhost'].includes(parsed.hostname)) {
    throw new Error('Safety stop: test URI must point to local MongoDB.');
  }

  const uriDbName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));

  if (uriDbName !== EXPECTED_DB) {
    throw new Error('Safety stop: URI database name does not match fixed test database.');
  }

  if (parsed.searchParams.get('replicaSet') !== 'rs0') {
    throw new Error('Safety stop: URI must explicitly specify replicaSet=rs0.');
  }

  const mongoose = require('../apps/api/node_modules/mongoose');

  const harvestSchema = require('../apps/api/dist/harvest/harvest.schema.js');
  const auditSchema = require('../apps/api/dist/audit/audit.schema.js');
  const harvestServiceModule = require('../apps/api/dist/harvest/harvest.service.js');
  const auditServiceModule = require('../apps/api/dist/audit/audit.service.js');
  const unitOfWorkModule = require('../apps/api/dist/common/unit-of-work.js');

  const conn = await mongoose.createConnection(uri, {
    serverSelectionTimeoutMS: 8000,
  }).asPromise();

  const suffix = crypto.randomBytes(6).toString('hex');

  const planCollection = `phase199_ha_plans_${suffix}`;
  const quoteCollection = `phase199_ha_quotes_${suffix}`;
  const costCollection = `phase199_ha_costs_${suffix}`;
  const auditCollection = `phase199_ha_audits_${suffix}`;

  const createdCollections = [];

  try {
    const hello = await conn.db.admin().command({ hello: 1 });

    if (hello.setName !== 'rs0' || hello.isWritablePrimary !== true) {
      throw new Error('Safety stop: MongoDB is not writable primary of replica set rs0.');
    }

    const existingCollections = await conn.db
      .listCollections({}, { nameOnly: true })
      .toArray();

    if (existingCollections.length !== 0) {
      throw new Error(
        `Safety stop: test database is not empty (${existingCollections.length} existing collection(s)). No test collections created.`
      );
    }

    await conn.db.createCollection(planCollection);
    createdCollections.push(planCollection);

    await conn.db.createCollection(quoteCollection);
    createdCollections.push(quoteCollection);

    await conn.db.createCollection(costCollection);
    createdCollections.push(costCollection);

    // Reject every audit write for the three Harvest entity types.
    await conn.db.createCollection(auditCollection, {
      validator: {
        entityType: { $nin: REJECTED_ENTITY_TYPES },
      },
      validationLevel: 'strict',
      validationAction: 'error',
    });
    createdCollections.push(auditCollection);

    const PlanModel = conn.model(
      `Phase199AllAtomicPlan_${suffix}`,
      harvestSchema.HarvestPlanSchema,
      planCollection
    );

    const QuoteModel = conn.model(
      `Phase199AllAtomicQuote_${suffix}`,
      harvestSchema.TimberQuoteSchema,
      quoteCollection
    );

    const CostModel = conn.model(
      `Phase199AllAtomicCost_${suffix}`,
      harvestSchema.HarvestCostSchema,
      costCollection
    );

    const AuditModel = conn.model(
      `Phase199AllAtomicAudit_${suffix}`,
      auditSchema.AuditEventSchema,
      auditCollection
    );

    await PlanModel.createIndexes();
    await QuoteModel.createIndexes();
    await CostModel.createIndexes();
    await AuditModel.createIndexes();

    const tenantId = `phase199-all-harvest-tenant-${suffix}`;
    const actorEmail = 'phase199-all-harvest-test@example.invalid';

    const context = {
      organizationId: tenantId,
      userId: `phase199-user-${suffix}`,
      roles: ['owner'],
    };

    const user = { email: actorEmail };

    // Seed one pre-existing plan. It must survive the update and cost failures.
    const originalPlanName = `Original plan ${suffix}`;

    const [seedPlan] = await PlanModel.create([{
      organizationId: tenantId,
      planName: originalPlanName,
      blockId: `TEST-BLOCK-${suffix}`,
      proposedStartDate: '2026-12-04',
      createdBy: actorEmail,
    }]);

    const service = new harvestServiceModule.HarvestService(
      PlanModel,
      QuoteModel,
      CostModel,
      new auditServiceModule.AuditService(AuditModel),
      new unitOfWorkModule.UnitOfWork(conn)
    );

    // 1. createPlan: failed audit must roll back the inserted plan.
    await expectAuditRejection('createPlan', () =>
      service.createPlan({
        planName: `Rejected plan ${suffix}`,
        blockId: `CREATE-BLOCK-${suffix}`,
        proposedStartDate: '2026-12-04',
        organizationId: 'untrusted-organization',
        createdBy: 'untrusted@example.invalid',
      }, user, context)
    );

    assert.equal(
      await PlanModel.countDocuments({
        organizationId: tenantId,
        blockId: `CREATE-BLOCK-${suffix}`,
      }),
      0,
      'createPlan: inserted plan must be rolled back'
    );

    console.log('PASS createPlan: business record was rolled back');

    // 2. updatePlan: failed audit must restore the original plan document.
    await expectAuditRejection('updatePlan', () =>
      service.updatePlan(String(seedPlan._id), {
        planName: `Updated plan ${suffix}`,
      }, user, context)
    );

    const planAfterUpdateFailure = await PlanModel.findOne({
      _id: seedPlan._id,
      organizationId: tenantId,
    }).lean();

    assert.ok(planAfterUpdateFailure, 'updatePlan: original plan must still exist');

    assert.equal(
      planAfterUpdateFailure.planName,
      originalPlanName,
      'updatePlan: original plan name must be restored after rollback'
    );

    console.log('PASS updatePlan: original business record remained unchanged');

    // 3. createQuote: failed audit must roll back the inserted quote.
    await expectAuditRejection('createQuote', () =>
      service.createQuote({
        buyerName: `Buyer ${suffix}`,
        productSpecification: 'GU7 sawlogs',
        unit: 'm3',
        quoteDate: '2026-12-04',
        pricePerUnit: 90000,
        organizationId: 'untrusted-organization',
        createdBy: 'untrusted@example.invalid',
      }, user, context)
    );

    assert.equal(
      await QuoteModel.countDocuments({ organizationId: tenantId }),
      0,
      'createQuote: inserted quote must be rolled back'
    );

    console.log('PASS createQuote: business record was rolled back');

    // 4. createCost: failed audit must roll back the inserted cost.
    await expectAuditRejection('createCost', () =>
      service.createCost({
        planId: String(seedPlan._id),
        category: 'transport',
        amountUgx: 125000,
        date: '2026-12-04',
        description: 'Controlled transaction rollback test',
        organizationId: 'untrusted-organization',
        createdBy: 'untrusted@example.invalid',
      }, user, context)
    );

    assert.equal(
      await CostModel.countDocuments({ organizationId: tenantId }),
      0,
      'createCost: inserted cost must be rolled back'
    );

    console.log('PASS createCost: business record was rolled back');

    // Independent final state checks.
    const finalPlans = await PlanModel.countDocuments({
      organizationId: tenantId,
    });

    const finalQuotes = await QuoteModel.countDocuments({
      organizationId: tenantId,
    });

    const finalCosts = await CostModel.countDocuments({
      organizationId: tenantId,
    });

    const finalAudits = await AuditModel.countDocuments({
      tenantId,
    });

    assert.equal(finalPlans, 1, 'only the original seed plan must remain');
    assert.equal(finalQuotes, 0, 'no quote may remain');
    assert.equal(finalCosts, 0, 'no cost may remain');
    assert.equal(finalAudits, 0, 'no rejected audit event may persist');

    console.log('');
    console.log('FINAL DATABASE STATE');
    console.log(`Plans:  ${finalPlans} (one original seed plan)`);
    console.log(`Quotes: ${finalQuotes}`);
    console.log(`Costs:  ${finalCosts}`);
    console.log(`Audits: ${finalAudits}`);

    console.log('');
    console.log('PASS all four workflows used real MongoDB transaction rollback');
    console.log('Harvest all-workflow atomic rollback integration test: 12/12 assertions passed');
  } finally {
    console.log('');
    console.log('PRESERVED TEST COLLECTIONS:');

    for (const collectionName of createdCollections) {
      console.log(`  ${collectionName}`);
    }

    await conn.close();
  }
}

main().catch((error) => {
  console.error(`FAIL: ${error.message}`);
  process.exitCode = 1;
});
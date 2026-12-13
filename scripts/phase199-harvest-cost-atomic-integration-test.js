#!/usr/bin/env node
'use strict';

const assert = require('assert');
const crypto = require('crypto');

const EXPECTED_DB = 'forestos_harvest_atomic_test_20261203';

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
    throw new Error('Safety stop: URI database name does not match the fixed test database.');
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

  const planCollection = `phase199_hc_plans_${suffix}`;
  const quoteCollection = `phase199_hc_quotes_${suffix}`;
  const costCollection = `phase199_hc_costs_${suffix}`;
  const auditCollection = `phase199_hc_audits_${suffix}`;

  const createdCollections = [];

  try {
    const hello = await conn.db.admin().command({ hello: 1 });

    if (hello.setName !== 'rs0' || hello.isWritablePrimary !== true) {
      throw new Error('Safety stop: connected MongoDB is not the writable primary of replica set rs0.');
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

    await conn.db.createCollection(costCollection);
    createdCollections.push(costCollection);

    await conn.db.createCollection(quoteCollection);
    createdCollections.push(quoteCollection);

    // Reject the Harvest audit event at MongoDB storage level.
    // The cost insert is expected to have been attempted first in the same transaction.
    await conn.db.createCollection(auditCollection, {
      validator: {
        entityType: { $ne: 'harvest_cost' },
      },
      validationLevel: 'strict',
      validationAction: 'error',
    });
    createdCollections.push(auditCollection);

    const modelSuffix = suffix;

    const PlanModel = conn.model(
      `Phase199HarvestPlan_${modelSuffix}`,
      harvestSchema.HarvestPlanSchema,
      planCollection
    );

    const QuoteModel = conn.model(
      `Phase199TimberQuote_${modelSuffix}`,
      harvestSchema.TimberQuoteSchema,
      quoteCollection
    );

    const CostModel = conn.model(
      `Phase199HarvestCost_${modelSuffix}`,
      harvestSchema.HarvestCostSchema,
      costCollection
    );

    const AuditModel = conn.model(
      `Phase199AuditEvent_${modelSuffix}`,
      auditSchema.AuditEventSchema,
      auditCollection
    );

    await PlanModel.createIndexes();
    await CostModel.createIndexes();
    await AuditModel.createIndexes();

    const tenantId = `phase199-harvest-tenant-${suffix}`;
    const actorEmail = 'phase199-harvest-test@example.invalid';

    const plan = await PlanModel.create({
      organizationId: tenantId,
      planName: `Atomic rollback test ${suffix}`,
      blockId: `TEST-BLOCK-${suffix}`,
      proposedStartDate: '2026-12-03',
      createdBy: actorEmail,
    });

    assert.equal(
      await PlanModel.countDocuments({ organizationId: tenantId }),
      1,
      'test plan must exist before cost operation'
    );

    const auditService = new auditServiceModule.AuditService(AuditModel);
    const unitOfWork = new unitOfWorkModule.UnitOfWork(conn);

    const service = new harvestServiceModule.HarvestService(
      PlanModel,
      QuoteModel,
      CostModel,
      auditService,
      unitOfWork
    );

    const context = {
      organizationId: tenantId,
      userId: `phase199-user-${suffix}`,
      roles: ['owner'],
    };

    const user = { email: actorEmail };

    const dto = {
      planId: String(plan._id),
      category: 'transport',
      amountUgx: 125000,
      date: '2026-12-03',
      description: 'Controlled transaction rollback test',

      // These untrusted values must be stripped by HarvestService.
      organizationId: 'untrusted-organization',
      createdBy: 'untrusted-actor@example.invalid',
    };

    let injectedFailure;

    try {
      await service.createCost(dto, user, context);
    } catch (error) {
      injectedFailure = error;
    }

    assert.ok(
      injectedFailure,
      'createCost must fail because MongoDB rejects the audit event'
    );

    assert.equal(
      injectedFailure.code,
      121,
      `expected MongoDB document validation error 121; received code ${injectedFailure.code}: ${injectedFailure.message}`
    );

    const remainingCosts = await CostModel.countDocuments({
      organizationId: tenantId,
      planId: String(plan._id),
    });

    const remainingAudits = await AuditModel.countDocuments({
      tenantId,
      entityType: 'harvest_cost',
    });

    const remainingPlans = await PlanModel.countDocuments({
      organizationId: tenantId,
    });

    assert.equal(
      remainingCosts,
      0,
      'cost insert must be rolled back after audit storage rejection'
    );

    assert.equal(
      remainingAudits,
      0,
      'rejected audit event must not persist'
    );

    assert.equal(
      remainingPlans,
      1,
      'pre-existing test plan must remain intact'
    );

    console.log('PASS real MongoDB replica-set transaction was used');
    console.log('PASS tenant-scoped Harvest plan lookup succeeded');
    console.log('PASS cost operation reached audit storage rejection (MongoDB code 121)');
    console.log('PASS cost insert was rolled back');
    console.log('PASS rejected audit event was not persisted');
    console.log('PASS pre-existing test plan remained intact');
    console.log('Harvest cost atomic rollback integration test: 6/6 passed');
  } finally {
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

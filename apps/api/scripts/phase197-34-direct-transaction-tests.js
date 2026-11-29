require('dotenv/config');
require('reflect-metadata');

const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const { PostingService } = require('../dist/accounting/posting.service');
const {
  ChartOfAccount,
  ChartOfAccountSchema,
  AccountingPeriod,
  AccountingPeriodSchema,
  JournalEntry,
  JournalEntrySchema,
  JournalLine,
  JournalLineSchema,
} = require('../dist/accounting/accounting.schema');

const {
  JournalSequence,
  JournalSequenceSchema,
} = require('../dist/accounting/journal-sequence.schema');

const {
  StockItem,
  StockItemSchema,
  StockMovement,
  StockMovementSchema,
} = require('../dist/inventory-control/inventory-control.schema');

const {
  InventoryControlGlService,
} = require('../dist/inventory-control/inventory-control-gl.service');

const {
  InventoryControlService,
} = require('../dist/inventory-control/inventory-control.service');

const ORGANIZATION_ID = 'phase19734-isolated-test-org';
const ACTOR = 'phase19734-test-user';

const context = {
  organizationId: ORGANIZATION_ID,
  userId: ACTOR,
  roles: ['owner'],
};

const results = [];
let connection;
let testDb;
let cleanupSucceeded = false;

function check(condition, message) {
  assert.ok(condition, message);
}

async function test(name, fn) {
  try {
    await fn();
    results.push({ test: name, result: 'PASS' });
    console.log(`PASS ${name}`);
  } catch (error) {
    results.push({
      test: name,
      result: 'FAIL',
      error: error?.stack || String(error),
    });
    console.error(`FAIL ${name}: ${error?.message || error}`);
  }
}

async function count(model, filter = {}) {
  return model.countDocuments(filter);
}

async function journalFor(movement) {
  return Entry.findOne({
    organizationId: ORGANIZATION_ID,
    sourceType: 'StockMovement',
    sourceId: String(movement._id),
  }).lean();
}

async function verifyBalanced(entry) {
  check(entry, 'Journal entry is missing');

  const lines = await Line.find({
    organizationId: ORGANIZATION_ID,
    journalEntryId: entry._id,
  }).lean();

  check(lines.length >= 2, 'Journal must contain at least two lines');

  const debit = lines.reduce((sum, line) => sum + Number(line.debit || 0), 0);
  const credit = lines.reduce((sum, line) => sum + Number(line.credit || 0), 0);

  check(Math.abs(debit - credit) <= 0.005, `Journal is unbalanced: ${debit} / ${credit}`);
  return lines;
}

let Account;
let Period;
let Entry;
let Line;
let Sequence;
let Item;
let Movement;
let inventory;

async function main() {
  const configuredUri =
    process.env.MONGODB_URI ||
    'mongodb://127.0.0.1:27017/forestos';

  const parsed = new URL(configuredUri);

  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname)) {
    throw new Error(
      `Safety stop: test harness only permits a local MongoDB host. Found ${parsed.hostname}`,
    );
  }

  if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol) ||
      parsed.protocol === 'mongodb+srv:') {
    throw new Error('Safety stop: unsupported MongoDB URI protocol.');
  }

  testDb = `forestos_phase197_34_${process.pid}_${Date.now()}`;

  if (testDb === 'forestos' || !testDb.startsWith('forestos_phase197_34_')) {
    throw new Error('Safety stop: invalid isolated database name.');
  }

  console.log(`Isolated database: ${testDb}`);
  console.log('Existing forestos database will not be selected.');

  connection = mongoose.createConnection(configuredUri, {
    dbName: testDb,
    serverSelectionTimeoutMS: 15000,
    connectTimeoutMS: 15000,
  });

  await connection.asPromise();

  check(connection.db.databaseName === testDb, 'MongoDB selected the wrong database');

  const hello = await connection.db.admin().command({ hello: 1 });

  check(
    hello.setName && hello.isWritablePrimary === true,
    'MongoDB must be a writable replica-set primary for transaction testing',
  );

  console.log(`Replica set: ${hello.setName}; writable primary: ${hello.isWritablePrimary}`);

  Account = connection.model(ChartOfAccount.name, ChartOfAccountSchema);
  Period = connection.model(AccountingPeriod.name, AccountingPeriodSchema);
  Entry = connection.model(JournalEntry.name, JournalEntrySchema);
  Line = connection.model(JournalLine.name, JournalLineSchema);
  Sequence = connection.model(JournalSequence.name, JournalSequenceSchema);
  Item = connection.model(StockItem.name, StockItemSchema);
  Movement = connection.model(StockMovement.name, StockMovementSchema);

  await Promise.all([
    Account.init(),
    Period.init(),
    Entry.init(),
    Line.init(),
    Sequence.init(),
    Item.init(),
    Movement.init(),
  ]);

  const accounts = [
    {
      organizationId: ORGANIZATION_ID,
      code: '1230',
      name: 'Test Inventory',
      type: 'asset',
      normalSide: 'debit',
      active: true,
      isSystem: true,
    },
    {
      organizationId: ORGANIZATION_ID,
      code: '3000',
      name: 'Test Owner Capital',
      type: 'equity',
      normalSide: 'credit',
      active: true,
      isSystem: true,
    },
    {
      organizationId: ORGANIZATION_ID,
      code: '6210',
      name: 'Test Fuel Expense',
      type: 'expense',
      normalSide: 'debit',
      active: true,
      isSystem: true,
    },
  ];

  await Account.insertMany(accounts);

  const posting = new PostingService(
    Entry,
    Line,
    Account,
    Period,
    Sequence,
    connection,
  );

  const gl = new InventoryControlGlService(posting);

  inventory = new InventoryControlService(
    Item,
    Movement,
    connection,
    gl,
  );

  let createdItem;
  let openingMovement;
  let issueMovement;

  const today = new Date().toISOString().slice(0, 10);

  await test('Opening stock creates item, movement and balanced journal atomically', async () => {
    createdItem = await inventory.createItem(context, {
      itemCode: 'P19734-FUEL-001',
      name: 'Phase 197.34 Test Diesel',
      category: 'fuel',
      unit: 'litre',
      quantityOnHand: 10,
      averageUnitCostUgx: 5000,
      reorderLevel: 1,
    }, ACTOR);

    check(createdItem, 'Stock item was not returned');
    check(Number(createdItem.quantityOnHand) === 10, 'Opening quantity is incorrect');

    openingMovement = await Movement.findOne({
      organizationId: ORGANIZATION_ID,
      movementCode: 'OPEN-P19734-FUEL-001',
    }).lean();

    check(openingMovement, 'Opening movement was not created');
    check(Number(openingMovement.balanceAfter) === 10, 'Opening movement balance is incorrect');

    const entry = await journalFor(openingMovement);
    const lines = await verifyBalanced(entry);

    check(
      lines.some(line => line.accountCode === '1230' && Number(line.debit) === 50000),
      'Opening journal is missing the inventory debit',
    );

    check(
      lines.some(line => line.accountCode === '3000' && Number(line.credit) === 50000),
      'Opening journal is missing the capital credit',
    );
  });

  await test('Inventory issue updates quantity and posts balanced GL', async () => {
    issueMovement = await inventory.postMovement(context, {
      itemId: String(createdItem._id),
      movementCode: 'P19734-ISSUE-001',
      movementType: 'issue',
      movementDate: today,
      quantity: 2,
      unitCostUgx: 5000,
      referenceType: 'phase19734_test',
      referenceCode: 'ISSUE-001',
      reason: 'Direct transaction test',
    }, ACTOR);

    const refreshed = await Item.findById(createdItem._id).lean();

    check(Number(refreshed.quantityOnHand) === 8, 'Issue did not reduce stock from 10 to 8');
    check(Number(issueMovement.balanceAfter) === 8, 'Issue movement balance is incorrect');

    const entry = await journalFor(issueMovement);
    const lines = await verifyBalanced(entry);

    check(
      lines.some(line => line.accountCode === '6210' && Number(line.debit) === 10000),
      'Issue journal is missing fuel expense debit',
    );

    check(
      lines.some(line => line.accountCode === '1230' && Number(line.credit) === 10000),
      'Issue journal is missing inventory credit',
    );
  });

  await test('Identical movement retry does not duplicate stock or journal', async () => {
    const beforeMovements = await count(Movement);
    const beforeEntries = await count(Entry);

    const retry = await inventory.postMovement(context, {
      itemId: String(createdItem._id),
      movementCode: 'P19734-ISSUE-001',
      movementType: 'issue',
      movementDate: today,
      quantity: 2,
      unitCostUgx: 5000,
      referenceType: 'phase19734_test',
      referenceCode: 'ISSUE-001',
      reason: 'Direct transaction test',
    }, ACTOR);

    const refreshed = await Item.findById(createdItem._id).lean();

    check(String(retry._id) === String(issueMovement._id), 'Retry returned a different movement');
    check(Number(refreshed.quantityOnHand) === 8, 'Retry changed stock quantity');
    check(await count(Movement) === beforeMovements, 'Retry created a duplicate movement');
    check(await count(Entry) === beforeEntries, 'Retry created a duplicate journal');
  });

  await test('Conflicting movement retry is rejected without changing stock', async () => {
    const beforeMovements = await count(Movement);
    const beforeEntries = await count(Entry);

    let rejected = false;

    try {
      await inventory.postMovement(context, {
        itemId: String(createdItem._id),
        movementCode: 'P19734-ISSUE-001',
        movementType: 'issue',
        movementDate: today,
        quantity: 3,
        unitCostUgx: 5000,
        referenceType: 'phase19734_test',
        referenceCode: 'ISSUE-001',
        reason: 'Conflicting payload',
      }, ACTOR);
    } catch {
      rejected = true;
    }

    const refreshed = await Item.findById(createdItem._id).lean();

    check(rejected, 'Conflicting retry was not rejected');
    check(Number(refreshed.quantityOnHand) === 8, 'Conflicting retry changed stock');
    check(await count(Movement) === beforeMovements, 'Conflicting retry created a movement');
    check(await count(Entry) === beforeEntries, 'Conflicting retry created a journal');
  });

  await test('Missing GL account causes complete inventory transaction rollback', async () => {
    const beforeMovements = await count(Movement);
    const beforeEntries = await count(Entry);
    const beforeQuantity = Number(
      (await Item.findById(createdItem._id).lean()).quantityOnHand,
    );

    let rejected = false;

    try {
      await inventory.postMovement(context, {
        itemId: String(createdItem._id),
        movementCode: 'P19734-MISSING-6230',
        movementType: 'adjustment_decrease',
        movementDate: today,
        quantity: 1,
        unitCostUgx: 5000,
        reason: 'Expected missing account rollback test',
      }, ACTOR);
    } catch (error) {
      rejected = true;
      console.log(`Expected GL rejection: ${error.message}`);
    }

    const refreshed = await Item.findById(createdItem._id).lean();

    check(rejected, 'Missing account did not reject posting');
    check(Number(refreshed.quantityOnHand) === beforeQuantity, 'Failed GL transaction changed stock');
    check(await count(Movement) === beforeMovements, 'Failed GL transaction left a movement');
    check(await count(Entry) === beforeEntries, 'Failed GL transaction left a journal');
  });

  await test('Locked accounting period rejects movement and rolls back stock', async () => {
    const periodStart = new Date('2026-01-01T00:00:00.000Z');
    const periodEnd = new Date('2026-01-31T23:59:59.999Z');

    await Period.create({
      organizationId: ORGANIZATION_ID,
      periodStart,
      periodEnd,
      status: 'closed',
      locked: true,
    });

    const beforeMovements = await count(Movement);
    const beforeEntries = await count(Entry);
    const beforeQuantity = Number(
      (await Item.findById(createdItem._id).lean()).quantityOnHand,
    );

    let rejected = false;

    try {
      await inventory.postMovement(context, {
        itemId: String(createdItem._id),
        movementCode: 'P19734-LOCKED-PERIOD',
        movementType: 'issue',
        movementDate: '2026-01-15',
        quantity: 1,
        unitCostUgx: 5000,
        reason: 'Expected locked period rejection',
      }, ACTOR);
    } catch (error) {
      rejected = true;
      console.log(`Expected period rejection: ${error.message}`);
    }

    const refreshed = await Item.findById(createdItem._id).lean();

    check(rejected, 'Locked period did not reject posting');
    check(Number(refreshed.quantityOnHand) === beforeQuantity, 'Locked-period attempt changed stock');
    check(await count(Movement) === beforeMovements, 'Locked-period attempt left a movement');
    check(await count(Entry) === beforeEntries, 'Locked-period attempt left a journal');
  });

  await test('Concurrent identical movement requests produce only one stock change', async () => {
    const beforeMovements = await count(Movement);
    const beforeEntries = await count(Entry);
    const beforeQuantity = Number(
      (await Item.findById(createdItem._id).lean()).quantityOnHand,
    );

    const request = {
      itemId: String(createdItem._id),
      movementCode: 'P19734-CONCURRENT-001',
      movementType: 'issue',
      movementDate: today,
      quantity: 1,
      unitCostUgx: 5000,
      referenceType: 'phase19734_test',
      referenceCode: 'CONCURRENT-001',
      reason: 'Concurrent idempotency test',
    };

    const outcomes = await Promise.allSettled([
      inventory.postMovement(context, request, ACTOR),
      inventory.postMovement(context, request, ACTOR),
    ]);

    const refreshed = await Item.findById(createdItem._id).lean();

    check(
      outcomes.some(result => result.status === 'fulfilled'),
      'Both concurrent movement requests failed',
    );

    check(
      Number(refreshed.quantityOnHand) === beforeQuantity - 1,
      'Concurrent requests did not produce exactly one stock reduction',
    );

    check(
      await count(Movement) === beforeMovements + 1,
      'Concurrent requests produced an incorrect movement count',
    );

    check(
      await count(Entry) === beforeEntries + 1,
      'Concurrent requests produced an incorrect journal count',
    );

    const movement = await Movement.findOne({
      organizationId: ORGANIZATION_ID,
      movementCode: 'P19734-CONCURRENT-001',
    }).lean();

    await verifyBalanced(await journalFor(movement));
  });

  await test('All persisted test journals are balanced and complete', async () => {
    const entries = await Entry.find({
      organizationId: ORGANIZATION_ID,
    }).lean();

    check(entries.length >= 2, 'Expected test journals were not created');

    for (const entry of entries) {
      await verifyBalanced(entry);
    }

    const orphanLines = await Line.countDocuments({
      organizationId: ORGANIZATION_ID,
      journalEntryId: { $nin: entries.map(entry => entry._id) },
    });

    check(orphanLines === 0, `Test database contains ${orphanLines} orphan journal lines`);
  });
}

async function cleanup() {
  if (!connection) return;

  try {
    if (connection.readyState === 1 && testDb &&
        connection.db.databaseName === testDb &&
        testDb.startsWith('forestos_phase197_34_')) {
      await connection.dropDatabase();
      cleanupSucceeded = true;
      console.log(`CLEANUP PASS: dropped isolated database ${testDb}`);
    }
  } catch (error) {
    console.error(`CLEANUP FAILURE: ${error.message}`);
  } finally {
    await connection.close().catch(() => {});
  }
}

(async () => {
  let fatalError;

  try {
    await main();
  } catch (error) {
    fatalError = error;
    console.error(`FATAL: ${error.stack || error}`);
  } finally {
    await cleanup();

    const passed = results.filter(result => result.result === 'PASS').length;
    const failed = results.filter(result => result.result === 'FAIL').length;

    console.log('\n========== PHASE 197.34 RESULTS ==========');
    for (const result of results) {
      console.log(`${result.result}: ${result.test}`);
    }

    console.log(`\nPassed: ${passed}`);
    console.log(`Failed: ${failed}`);
    console.log(`Database cleanup: ${cleanupSucceeded ? 'PASS' : 'NOT CONFIRMED'}`);

    if (fatalError || failed || !cleanupSucceeded) {
      process.exitCode = 1;
    } else {
      console.log('\nPHASE 197.34 DIRECT TRANSACTION TESTS PASSED.');
    }
  }
})();

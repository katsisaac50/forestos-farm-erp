'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  resolveDatabaseTarget,
  sameKey,
  expectedIndexName,
  normalizedOptions,
  assertUniqueIndexSafe,
  reconcileCollection,
} = require('./phase216-integration-outbox-index-migration');

function mockCollection(indexes = [], records = [], duplicates = []) {
  const calls = {
    created: [],
    find: 0,
    aggregate: 0,
  };

  const collection = {
    listIndexes: () => ({
      toArray: async () => indexes,
    }),

    find: () => {
      calls.find++;
      return {
        limit: () => ({
          toArray: async () => records,
        }),
      };
    },

    aggregate: () => {
      calls.aggregate++;
      return {
        toArray: async () => duplicates,
      };
    },

    createIndex: async (key, options) => {
      calls.created.push({ key, options });
      return options.name || expectedIndexName(key, options);
    },
  };

  return { collection, calls };
}

function mockDb(collection, exists = true) {
  return {
    listCollections: () => ({
      hasNext: async () => exists,
    }),
    collection: () => collection,
  };
}

test('rejects missing database URI', () => {
  assert.throws(
    () => resolveDatabaseTarget(undefined),
    /FORESTOS_TEST_MONGODB_URI is required/,
  );
});

test('rejects remote MongoDB hosts', () => {
  assert.throws(
    () => resolveDatabaseTarget(
      'mongodb://example.com:27017/forestos_integration_test',
    ),
    /only a local MongoDB host/,
  );
});

test('rejects databases other than the approved test database', () => {
  assert.throws(
    () => resolveDatabaseTarget(
      'mongodb://127.0.0.1:27017/forestos_production',
    ),
    /Refusing database/,
  );
});

test('accepts the approved local test database', () => {
  assert.deepEqual(
    resolveDatabaseTarget(
      'mongodb://127.0.0.1:27017/forestos_integration_test',
    ),
    {
      host: '127.0.0.1',
      databaseName: 'forestos_integration_test',
    },
  );
});

test('generates deterministic compound index names', () => {
  assert.equal(
    expectedIndexName(
      { organizationId: 1, eventId: 1, consumerName: 1 },
      {},
    ),
    'organizationId_1_eventId_1_consumerName_1',
  );
});

test('respects explicitly named schema indexes', () => {
  assert.equal(
    expectedIndexName(
      { organizationId: 1, eventId: 1, consumerName: 1 },
      { name: 'uq_integration_inbox_org_event_consumer' },
    ),
    'uq_integration_inbox_org_event_consumer',
  );
});

test('compares index key order as part of the index contract', () => {
  assert.equal(
    sameKey({ organizationId: 1, eventId: 1 }, { organizationId: 1, eventId: 1 }),
    true,
  );

  assert.equal(
    sameKey({ organizationId: 1, eventId: 1 }, { eventId: 1, organizationId: 1 }),
    false,
  );
});

test('normalizes only relevant index options', () => {
  assert.deepEqual(
    normalizedOptions({
      unique: true,
      background: true,
      name: 'sample',
    }),
    { unique: true },
  );
});

test('rejects an existing index with a mismatched name', async () => {
  const { collection } = mockCollection([
    {
      name: 'wrong_index_name',
      key: { eventId: 1 },
      unique: true,
    },
  ]);

  await assert.rejects(
    () => reconcileCollection(
      mockDb(collection),
      'integration_inbox',
      {
        indexes: () => [
          [{ eventId: 1 }, { unique: true, name: 'expected_index_name' }],
        ],
      },
      false,
    ),
    /Index name mismatch/,
  );
});

test('rejects an existing index with mismatched options', async () => {
  const { collection } = mockCollection([
    {
      name: 'expected_index_name',
      key: { eventId: 1 },
      unique: false,
    },
  ]);

  await assert.rejects(
    () => reconcileCollection(
      mockDb(collection),
      'integration_inbox',
      {
        indexes: () => [
          [{ eventId: 1 }, { unique: true, name: 'expected_index_name' }],
        ],
      },
      false,
    ),
    /Index option mismatch/,
  );
});

test('refuses to proceed when the required collection is missing', async () => {
  const { collection } = mockCollection([]);

  await assert.rejects(
    () => reconcileCollection(
      mockDb(collection, false),
      'integration_inbox',
      { indexes: () => [] },
      false,
    ),
    /Required collection .* does not exist/,
  );
});

test('checks malformed key fields before creating a unique index', async () => {
  const { collection, calls } = mockCollection([], [{ _id: 'bad-record' }]);

  await assert.rejects(
    () => assertUniqueIndexSafe(
      collection,
      { organizationId: 1, eventId: 1 },
    ),
    /missing or blank key fields/,
  );

  assert.equal(calls.aggregate, 0);
});

test('rejects duplicate candidate keys before unique index creation', async () => {
  const { collection } = mockCollection(
    [],
    [],
    [{ _id: { organizationId: 'org-1', eventId: 'event-1' }, count: 2 }],
  );

  await assert.rejects(
    () => assertUniqueIndexSafe(
      collection,
      { organizationId: 1, eventId: 1 },
    ),
    /Duplicate key groups found/,
  );
});

test('dry-run does not create a missing non-unique index', async () => {
  const { collection, calls } = mockCollection([]);

  await reconcileCollection(
    mockDb(collection),
    'integration_outbox',
    {
      indexes: () => [
        [{ status: 1 }, {}],
      ],
    },
    false,
  );

  assert.equal(calls.created.length, 0);
});

test('apply creates a missing validated unique index', async () => {
  const { collection, calls } = mockCollection([]);

  await reconcileCollection(
    mockDb(collection),
    'integration_inbox',
    {
      indexes: () => [
        [{ eventId: 1 }, { unique: true, name: 'uq_event' }],
      ],
    },
    true,
  );

  assert.equal(calls.created.length, 1);
  assert.deepEqual(calls.created[0], {
    key: { eventId: 1 },
    options: { unique: true, name: 'uq_event' },
  });
});

test('does not recreate an already compliant index', async () => {
  const { collection, calls } = mockCollection([
    {
      name: 'uq_event',
      key: { eventId: 1 },
      unique: true,
    },
  ]);

  await reconcileCollection(
    mockDb(collection),
    'integration_inbox',
    {
      indexes: () => [
        [{ eventId: 1 }, { unique: true, name: 'uq_event' }],
      ],
    },
    true,
  );

  assert.equal(calls.created.length, 0);
});
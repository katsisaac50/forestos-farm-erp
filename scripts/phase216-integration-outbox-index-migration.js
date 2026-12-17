'use strict';

const path = require('path');

const EXPECTED_DATABASE = 'forestos_integration_test';
const CONFIRMATION = 'CONFIRM_INTEGRATION_OUTBOX_INDEX_MIGRATION';

function resolveDatabaseTarget(uri) {
  if (!uri || typeof uri !== 'string') {
    throw new Error('FORESTOS_TEST_MONGODB_URI is required.');
  }

  const parsed = new URL(uri);
  const host = parsed.hostname.toLowerCase();
  const databaseName = decodeURIComponent(
    parsed.pathname.replace(/^\/+/, '').split('?')[0],
  );

  if (!['127.0.0.1', 'localhost'].includes(host)) {
    throw new Error('Refusing connection: only a local MongoDB host is permitted.');
  }

  if (databaseName !== EXPECTED_DATABASE) {
    throw new Error(
      `Refusing database "${databaseName}". Expected "${EXPECTED_DATABASE}".`,
    );
  }

  return { host, databaseName };
}

function keyEntries(key) {
  return Object.entries(key);
}

function sameKey(left, right) {
  return JSON.stringify(keyEntries(left)) === JSON.stringify(keyEntries(right));
}

function expectedIndexName(key, options) {
  if (options.name) return options.name;

  return keyEntries(key)
    .map(([field, direction]) => `${field}_${direction}`)
    .join('_');
}

function normalizedOptions(options = {}) {
  const result = {};

  if (options.unique === true) result.unique = true;
  if (options.sparse === true) result.sparse = true;

  if (options.partialFilterExpression) {
    result.partialFilterExpression = options.partialFilterExpression;
  }

  if (options.expireAfterSeconds !== undefined) {
    result.expireAfterSeconds = options.expireAfterSeconds;
  }

  if (options.collation) result.collation = options.collation;

  return result;
}

async function assertUniqueIndexSafe(collection, key) {
  const fields = Object.keys(key);

  const missingConditions = fields.flatMap((field) => [
    { [field]: { $exists: false } },
    { [field]: null },
    { [field]: '' },
  ]);

  const malformed = await collection.find(
    { $or: missingConditions },
    { projection: { _id: 1, ...Object.fromEntries(fields.map((f) => [f, 1])) } },
  ).limit(5).toArray();

  if (malformed.length > 0) {
    throw new Error(
      `Cannot create unique index. Documents have missing or blank key fields: ${JSON.stringify(malformed)}`,
    );
  }

  const groupKey = Object.fromEntries(fields.map((field) => [field, `$${field}`]));

  const duplicates = await collection.aggregate([
    {
      $group: {
        _id: groupKey,
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
    { $limit: 5 },
  ]).toArray();

  if (duplicates.length > 0) {
    throw new Error(
      `Cannot create unique index. Duplicate key groups found: ${JSON.stringify(duplicates)}`,
    );
  }
}

async function reconcileCollection(db, collectionName, schema, apply) {
  const collectionExists = await db.listCollections(
    { name: collectionName },
    { nameOnly: true },
  ).hasNext();

  if (!collectionExists) {
    throw new Error(
      `Required collection "${collectionName}" does not exist. Migration will not create collections.`,
    );
  }

  const collection = db.collection(collectionName);
  const actualIndexes = await collection.listIndexes().toArray();
  const expectedIndexes = schema.indexes();

  console.log(`\n===== ${collectionName} =====`);

  for (const [key, schemaOptions] of expectedIndexes) {
    const expectedName = expectedIndexName(key, schemaOptions);
    const expectedUnique = schemaOptions.unique === true;

    const sameName = actualIndexes.find((index) => index.name === expectedName);
    const sameKey = actualIndexes.find((index) => sameKeySafe(index.key, key));

    if (sameName && !sameKeyNameSafe(sameName.key, key)) {
      throw new Error(
        `Index name conflict in ${collectionName}: "${expectedName}" already belongs to a different key.`,
      );
    }

    if (sameKey) {
      if (sameKey.name !== expectedName) {
        throw new Error(
          `Index name mismatch in ${collectionName}: found "${sameKey.name}", expected "${expectedName}". No index will be replaced.`,
        );
      }

      const expectedOptions = normalizedOptions(schemaOptions);
      const actualOptions = normalizedOptions(sameKey);

      if (
        JSON.stringify(expectedOptions) !==
        JSON.stringify(actualOptions)
      ) {
        throw new Error(
          `Index option mismatch in ${collectionName} for "${expectedName}". Expected ${JSON.stringify(expectedOptions)}, found ${JSON.stringify(actualOptions)}. No index will be replaced.`,
        );
      }

      console.log(`COMPLIANT: ${sameKey.name}`);
      continue;
    }

    if (sameName) {
      throw new Error(`Index name conflict: ${expectedName}`);
    }

    if (expectedUnique) {
      await assertUniqueIndexSafe(collection, key);
    }

    const createOptions = normalizedOptions(schemaOptions);

    if (schemaOptions.name) {
      createOptions.name = schemaOptions.name;
    }

    if (apply) {
      await collection.createIndex(key, createOptions);
      console.log(`CREATED: ${expectedName}`);
    } else {
      console.log(`WOULD CREATE: ${expectedName}`);
    }
  }
}

function sameKeySafe(left, right) {
  return sameKey(left, right);
}

function sameKeyNameSafe(left, right) {
  return sameKey(left, right);
}

async function main() {
  const uri = process.env.FORESTOS_TEST_MONGODB_URI;
  const { databaseName } = resolveDatabaseTarget(uri);

  const apply = process.env[CONFIRMATION] === 'YES';

  if (process.env[CONFIRMATION] && !apply) {
    throw new Error(`${CONFIRMATION} must be exactly YES when supplied.`);
  }

  const apiModules = path.resolve(__dirname, '../apps/api/node_modules');

  process.env.TS_NODE_PROJECT = path.resolve(
    __dirname,
    '../apps/api/tsconfig.json',
  );

  require(require.resolve('reflect-metadata', { paths: [apiModules] }));

  require(
    require.resolve('ts-node/register/transpile-only', {
      paths: [apiModules],
    }),
  );

  const mongoose = require(
    require.resolve('mongoose', { paths: [apiModules] }),
  );

  const inboxSchema = require(
    '../apps/api/src/integration-outbox/integration-inbox.schema.ts',
  ).IntegrationInboxRecordSchema;

  const outboxSchema = require(
    '../apps/api/src/integration-outbox/integration-outbox.schema.ts',
  ).IntegrationOutboxEventSchema;

  console.log(`Database: ${databaseName}`);
  console.log(`Mode: ${apply ? 'EXPLICIT APPLY' : 'DRY RUN'}`);

  if (!apply) {
    console.log('No database changes will be made.');
  }

  const connection = await mongoose.createConnection(uri, {
    serverSelectionTimeoutMS: 8000,
    connectTimeoutMS: 8000,
  }).asPromise();

  try {
    if (connection.db.databaseName !== EXPECTED_DATABASE) {
      throw new Error('Connected database identity check failed.');
    }

    await reconcileCollection(
      connection.db,
      'integration_inbox',
      inboxSchema,
      apply,
    );

    await reconcileCollection(
      connection.db,
      'integration_outbox',
      outboxSchema,
      apply,
    );

    console.log(
      apply
        ? '\nINTEGRATION OUTBOX INDEX MIGRATION COMPLETED.'
        : '\nDRY RUN COMPLETED. No database changes were made.',
    );
  } finally {
    await connection.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('\nMIGRATION FAILED:', error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  resolveDatabaseTarget,
  sameKey,
  expectedIndexName,
  normalizedOptions,
  assertUniqueIndexSafe,
  reconcileCollection,
};
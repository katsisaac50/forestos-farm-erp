/**
 * Phase 217: install the database uniqueness constraints required by the
 * central reference-number allocator and workforce labour-entry references.
 *
 * Usage:
 *   MONGODB_URI="..." node apps/api/scripts/phase217-reference-number-index-migration.js
 *
 * The script checks for duplicate existing values before creating indexes.
 * It does not rewrite, renumber, or delete business records.
 */
require('dotenv').config();
const mongoose = require('mongoose');

async function assertNoDuplicates(collection, pipeline, label) {
  const duplicates = await collection.aggregate(pipeline).limit(10).toArray();
  if (duplicates.length) {
    throw new Error(
      `Cannot install ${label} index: duplicate data exists. Review these groups: ${JSON.stringify(duplicates)}`,
    );
  }
}

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required.');

  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const referenceSequences = db.collection('referencesequences');
  const farmWorkers = db.collection('farmworkers');
  const labourTasks = db.collection('labourtasks');
  const labourEntries = db.collection('labourentries');

  await assertNoDuplicates(
    referenceSequences,
    [
      { $group: { _id: { organizationId: '$organizationId', documentType: '$documentType', year: '$year' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ],
    'organization/document-type/year reference sequence',
  );

  await assertNoDuplicates(
    farmWorkers,
    [
      { $group: { _id: { organizationId: '$organizationId', workerCode: '$workerCode' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ],
    'workforce worker reference',
  );

  await assertNoDuplicates(
    labourTasks,
    [
      { $group: { _id: { organizationId: '$organizationId', taskCode: '$taskCode' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ],
    'workforce task reference',
  );

  await assertNoDuplicates(
    labourEntries,
    [
      { $match: { entryCode: { $type: 'string' } } },
      { $group: { _id: { organizationId: '$organizationId', entryCode: '$entryCode' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ],
    'workforce labour-entry reference',
  );

  await farmWorkers.createIndex(
    { organizationId: 1, workerCode: 1 },
    { unique: true },
  );
  await labourTasks.createIndex(
    { organizationId: 1, taskCode: 1 },
    { unique: true },
  );
  await referenceSequences.createIndex(
    { organizationId: 1, documentType: 1, year: 1 },
    { unique: true, name: 'uniq_reference_sequence_org_type_year' },
  );
  await labourEntries.createIndex(
    { organizationId: 1, entryCode: 1 },
    {
      unique: true,
      name: 'uniq_workforce_labour_entry_reference_per_org',
      partialFilterExpression: { entryCode: { $type: 'string' } },
    },
  );

  console.log('Phase 217 reference-number indexes installed successfully.');
  console.log('Existing worker, task and labour-entry records were not modified.');
}

main()
  .catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });

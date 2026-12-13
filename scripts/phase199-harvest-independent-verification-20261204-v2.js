const databaseName = "forestos_harvest_all_atomic_test_20261204";
const suffix = "af6d76f0ce16";
const tenantId = "phase199-all-harvest-tenant-" + suffix;

// Explicitly select the intended database on the connected local server.
const targetDb = db.getSiblingDB(databaseName);

function verify(condition, message) {
  if (!condition) throw new Error("VERIFICATION FAILED: " + message);
  print("PASS: " + message);
}

verify(targetDb.getName() === databaseName, "Explicitly selected exact test database");

const hello = targetDb.adminCommand({ hello: 1 });
verify(hello.setName === "rs0", "Connected to replica set rs0");

const expected = [
  "phase199_ha_plans_" + suffix,
  "phase199_ha_quotes_" + suffix,
  "phase199_ha_costs_" + suffix,
  "phase199_ha_audits_" + suffix
].sort();

const actual = targetDb.getCollectionNames().sort();

print("\nCOLLECTIONS:");
actual.forEach(name => print("  " + name));

verify(
  actual.length === expected.length &&
  expected.every(name => actual.includes(name)),
  "Exactly the four expected test collections exist"
);

const plans = targetDb.getCollection("phase199_ha_plans_" + suffix);
const quotes = targetDb.getCollection("phase199_ha_quotes_" + suffix);
const costs = targetDb.getCollection("phase199_ha_costs_" + suffix);
const audits = targetDb.getCollection("phase199_ha_audits_" + suffix);

const planCount = plans.countDocuments({});
const quoteCount = quotes.countDocuments({});
const costCount = costs.countDocuments({});
const auditCount = audits.countDocuments({});

print("\nDOCUMENT COUNTS:");
print("Plans: " + planCount);
print("Quotes: " + quoteCount);
print("Costs: " + costCount);
print("Audits: " + auditCount);

verify(planCount === 1, "Exactly one plan remains");
verify(quoteCount === 0, "No quotes remain");
verify(costCount === 0, "No costs remain");
verify(auditCount === 0, "No audit events remain");

const seed = plans.findOne(
  { organizationId: tenantId },
  { _id: 1, organizationId: 1, planName: 1, blockId: 1, proposedStartDate: 1 }
);

verify(seed !== null, "Original tenant-scoped seed plan exists");
verify(seed.planName === "Original plan " + suffix, "Original plan name unchanged");
verify(seed.blockId === "TEST-BLOCK-" + suffix, "Original block identifier unchanged");

print("\nSEED PLAN:");
printjson(seed);

const auditInfo = targetDb.getCollectionInfos({
  name: "phase199_ha_audits_" + suffix
})[0];

verify(auditInfo !== undefined, "Audit collection metadata exists");

const validator = auditInfo.options.validator;

verify(
  validator &&
  validator.entityType &&
  Array.isArray(validator.entityType.$nin) &&
  ["harvest_plan", "timber_quote", "harvest_cost"].every(
    value => validator.entityType.$nin.includes(value)
  ),
  "Audit validator rejects all three Harvest entity types"
);

verify(
  auditInfo.options.validationAction === "error",
  "Audit validation action is error"
);

print("\nPHASE .137C: ALL INDEPENDENT CHECKS PASSED.");
print("Read-only verification; no database writes or deletions performed.");

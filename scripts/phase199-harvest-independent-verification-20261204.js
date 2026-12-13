const expected = {
  plans: "phase199_ha_plans_af6d76f0ce16",
  quotes: "phase199_ha_quotes_af6d76f0ce16",
  costs: "phase199_ha_costs_af6d76f0ce16",
  audits: "phase199_ha_audits_af6d76f0ce16"
};

const tenantId = "phase199-all-harvest-tenant-af6d76f0ce16";
const databaseName = "forestos_harvest_all_atomic_test_20261204";

function verify(condition, message) {
  if (!condition) {
    throw new Error("VERIFICATION FAILED: " + message);
  }
  print("PASS: " + message);
}

verify(db.getName() === databaseName, "Connected to exact isolated test database");

const hello = db.adminCommand({ hello: 1 });
verify(hello.setName === "rs0", "MongoDB replica set is rs0");

const actualNames = db.getCollectionNames().sort();
const expectedNames = Object.values(expected).sort();

print("\nPRESERVED COLLECTIONS:");
actualNames.forEach(name => print("  " + name));

verify(
  expectedNames.length === actualNames.length &&
  expectedNames.every(name => actualNames.includes(name)),
  "Exactly the four expected test collections exist"
);

const plans = db.getCollection(expected.plans);
const quotes = db.getCollection(expected.quotes);
const costs = db.getCollection(expected.costs);
const audits = db.getCollection(expected.audits);

const planCount = plans.countDocuments({});
const quoteCount = quotes.countDocuments({});
const costCount = costs.countDocuments({});
const auditCount = audits.countDocuments({});

print("\nINDEPENDENT DOCUMENT COUNTS:");
print("Plans:  " + planCount);
print("Quotes: " + quoteCount);
print("Costs:  " + costCount);
print("Audits: " + auditCount);

verify(planCount === 1, "Exactly one plan document remains");
verify(quoteCount === 0, "No quote documents remain");
verify(costCount === 0, "No cost documents remain");
verify(auditCount === 0, "No audit documents remain");

const seedPlan = plans.findOne(
  { organizationId: tenantId },
  {
    _id: 1,
    organizationId: 1,
    planName: 1,
    blockId: 1,
    proposedStartDate: 1
  }
);

verify(seedPlan !== null, "Original tenant-scoped seed plan exists");
verify(
  seedPlan.planName === "Original plan af6d76f0ce16",
  "Original seed plan name is unchanged"
);
verify(
  seedPlan.blockId === "TEST-BLOCK-af6d76f0ce16",
  "Original seed plan block identifier is unchanged"
);

print("\nORIGINAL SEED PLAN:");
printjson(seedPlan);

const auditInfo = db.getCollectionInfos({ name: expected.audits })[0];

verify(auditInfo !== undefined, "Audit collection metadata is present");

const validator = auditInfo.options.validator;

verify(
  validator &&
  validator.entityType &&
  Array.isArray(validator.entityType.$nin) &&
  ["harvest_plan", "timber_quote", "harvest_cost"].every(
    value => validator.entityType.$nin.includes(value)
  ),
  "Audit collection validator rejects all three Harvest entity types"
);

verify(
  auditInfo.options.validationAction === "error",
  "Audit collection validation action is error"
);

print("\nINDEPENDENT VERIFICATION SUMMARY");
print("Plans: 1 original seed plan");
print("Quotes: 0");
print("Costs: 0");
print("Audits: 0");
print("Exactly four test collections preserved.");
print("No database writes or deletions were performed.");
print("\nPHASE .137: ALL INDEPENDENT CHECKS PASSED.");
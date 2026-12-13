const database = db.getName();

function fail(message) {
  throw new Error(message);
}

function getIndex(list, name) {
  return list.find(x => x.name === name);
}

function exactKey(index, expected) {
  if (!index || !index.key) return false;
  const actual = Object.keys(index.key);
  const wanted = Object.keys(expected);
  if (actual.length !== wanted.length) return false;
  return wanted.every(k => index.key[k] === expected[k]);
}

try {
  if (database !== "forestos") fail("Wrong database.");

  const checks = [];

  const definitions = [
    {
      collection: "investmentscenarios",
      oldIndex: "scenarioCode_1",
      newIndex: "organizationId_1_scenarioCode_1",
      expectedKey: { organizationId: 1, scenarioCode: 1 }
    },
    {
      collection: "investmentdecisions",
      oldIndex: "decisionCode_1",
      newIndex: "organizationId_1_decisionCode_1",
      expectedKey: { organizationId: 1, decisionCode: 1 }
    }
  ];

  for (const definition of definitions) {
    if (!db.getCollectionNames().includes(definition.collection)) {
      fail("Missing collection: " + definition.collection);
    }

    const collection = db.getCollection(definition.collection);
    const count = collection.countDocuments({});
    const indexList = collection.getIndexes();

    const newIndex = getIndex(indexList, definition.newIndex);
    const oldIndex = getIndex(indexList, definition.oldIndex);

    if (!newIndex) fail("Missing new index: " + definition.newIndex);
    if (newIndex.unique !== true) fail("New index is not unique: " + definition.newIndex);
    if (!exactKey(newIndex, definition.expectedKey)) {
      fail("New index key definition is incorrect: " + definition.newIndex);
    }

    if (oldIndex) fail("Old global unique index still exists: " + definition.oldIndex);

    checks.push({
      collection: definition.collection,
      documentCount: count,
      newIndexName: newIndex.name,
      newIndexKey: newIndex.key,
      newIndexUnique: newIndex.unique,
      oldGlobalIndexAbsent: true,
      indexes: indexList
    });
  }

  print("H18R7_VERIFY:" + JSON.stringify({
    success: true,
    database: database,
    readOnly: true,
    collections: checks,
    completedAt: new Date().toISOString()
  }));

} catch (error) {
  print("H18R7_VERIFY:" + JSON.stringify({
    success: false,
    database: database,
    readOnly: true,
    error: String(error)
  }));
  quit(2);
}

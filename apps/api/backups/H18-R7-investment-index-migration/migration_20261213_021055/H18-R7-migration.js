const dbName = db.getName();

function stop(message) {
  print("H18R7_RESULT:" + JSON.stringify({
    success: false,
    stage: "stopped",
    message: message,
    database: dbName
  }));
  quit(2);
}

function indexes(collectionName) {
  return db.getCollection(collectionName).getIndexes();
}

function findIndex(list, name) {
  return list.find(x => x.name === name);
}

function isExactKey(index, expected) {
  if (!index || !index.key) return false;
  const actual = Object.keys(index.key);
  const wanted = Object.keys(expected);
  if (actual.length !== wanted.length) return false;
  return wanted.every(k => index.key[k] === expected[k]);
}

try {
  if (dbName !== "forestos") {
    stop("Database name did not match forestos.");
  }

  const scenarioName = "investmentscenarios";
  const decisionName = "investmentdecisions";

  const scenarioOld = "scenarioCode_1";
  const decisionOld = "decisionCode_1";

  const scenarioNew = "organizationId_1_scenarioCode_1";
  const decisionNew = "organizationId_1_decisionCode_1";

  const scenarioCollection = db.getCollection(scenarioName);
  const decisionCollection = db.getCollection(decisionName);

  if (!db.getCollectionNames().includes(scenarioName) ||
      !db.getCollectionNames().includes(decisionName)) {
    stop("One or both target collections are missing.");
  }

  const scenarioCount = scenarioCollection.countDocuments({});
  const decisionCount = decisionCollection.countDocuments({});

  if (scenarioCount !== 0 || decisionCount !== 0) {
    stop("Safety stop: target collections are no longer empty.");
  }

  let scenarioIndexes = indexes(scenarioName);
  let decisionIndexes = indexes(decisionName);

  const oldScenarioIndex = findIndex(scenarioIndexes, scenarioOld);
  const oldDecisionIndex = findIndex(decisionIndexes, decisionOld);

  if (!oldScenarioIndex ||
      oldScenarioIndex.unique !== true ||
      !isExactKey(oldScenarioIndex, { scenarioCode: 1 })) {
    stop("The expected old scenario unique index was not found exactly.");
  }

  if (!oldDecisionIndex ||
      oldDecisionIndex.unique !== true ||
      !isExactKey(oldDecisionIndex, { decisionCode: 1 })) {
    stop("The expected old decision unique index was not found exactly.");
  }

  if (findIndex(scenarioIndexes, scenarioNew) ||
      findIndex(decisionIndexes, decisionNew)) {
    stop("A new index name already exists. Manual review required.");
  }

  // Record existing non-target indexes to verify preservation.
  const scenarioPreserved = scenarioIndexes
    .filter(x => x.name !== "_id_" && x.name !== scenarioOld)
    .map(x => x.name).sort();

  const decisionPreserved = decisionIndexes
    .filter(x => x.name !== "_id_" && x.name !== decisionOld)
    .map(x => x.name).sort();

  // ----------------------------------------------------------
  // Stage A: Create both new compound unique indexes.
  // Old global unique indexes remain in place at this stage.
  // ----------------------------------------------------------

  scenarioCollection.createIndex(
    { organizationId: 1, scenarioCode: 1 },
    { unique: true, name: scenarioNew }
  );

  decisionCollection.createIndex(
    { organizationId: 1, decisionCode: 1 },
    { unique: true, name: decisionNew }
  );

  scenarioIndexes = indexes(scenarioName);
  decisionIndexes = indexes(decisionName);

  const scenarioCreated = findIndex(scenarioIndexes, scenarioNew);
  const decisionCreated = findIndex(decisionIndexes, decisionNew);

  if (!scenarioCreated ||
      scenarioCreated.unique !== true ||
      !isExactKey(scenarioCreated, {
        organizationId: 1,
        scenarioCode: 1
      })) {
    stop("New scenario compound unique index failed verification. Old indexes retained.");
  }

  if (!decisionCreated ||
      decisionCreated.unique !== true ||
      !isExactKey(decisionCreated, {
        organizationId: 1,
        decisionCode: 1
      })) {
    stop("New decision compound unique index failed verification. Old indexes retained.");
  }

  // ----------------------------------------------------------
  // Stage B: Only after both new indexes verify, drop the
  // two exact old global unique indexes.
  // ----------------------------------------------------------

  scenarioCollection.dropIndex(scenarioOld);
  decisionCollection.dropIndex(decisionOld);

  // ----------------------------------------------------------
  // Stage C: Final verification
  // ----------------------------------------------------------

  scenarioIndexes = indexes(scenarioName);
  decisionIndexes = indexes(decisionName);

  const finalScenario = findIndex(scenarioIndexes, scenarioNew);
  const finalDecision = findIndex(decisionIndexes, decisionNew);

  if (!finalScenario || finalScenario.unique !== true ||
      !isExactKey(finalScenario, {
        organizationId: 1,
        scenarioCode: 1
      })) {
    stop("Final scenario index verification failed.");
  }

  if (!finalDecision || finalDecision.unique !== true ||
      !isExactKey(finalDecision, {
        organizationId: 1,
        decisionCode: 1
      })) {
    stop("Final decision index verification failed.");
  }

  if (findIndex(scenarioIndexes, scenarioOld) ||
      findIndex(decisionIndexes, decisionOld)) {
    stop("An old global unique index remains.");
  }

  const finalScenarioPreserved = scenarioIndexes
    .filter(x => x.name !== "_id_" && x.name !== scenarioNew)
    .map(x => x.name).sort();

  const finalDecisionPreserved = decisionIndexes
    .filter(x => x.name !== "_id_" && x.name !== decisionNew)
    .map(x => x.name).sort();

  if (JSON.stringify(scenarioPreserved) !==
      JSON.stringify(finalScenarioPreserved)) {
    stop("Scenario non-target index preservation check failed.");
  }

  if (JSON.stringify(decisionPreserved) !==
      JSON.stringify(finalDecisionPreserved)) {
    stop("Decision non-target index preservation check failed.");
  }

  const finalScenarioCount = scenarioCollection.countDocuments({});
  const finalDecisionCount = decisionCollection.countDocuments({});

  if (finalScenarioCount !== 0 || finalDecisionCount !== 0) {
    stop("Unexpected collection count change detected.");
  }

  print("H18R7_RESULT:" + JSON.stringify({
    success: true,
    database: dbName,
    collections: {
      investmentscenarios: {
        documentCount: finalScenarioCount,
        newUniqueIndex: scenarioNew,
        oldGlobalIndexRemoved: scenarioOld,
        indexes: scenarioIndexes
      },
      investmentdecisions: {
        documentCount: finalDecisionCount,
        newUniqueIndex: decisionNew,
        oldGlobalIndexRemoved: decisionOld,
        indexes: decisionIndexes
      }
    },
    nonTargetIndexesPreserved: true,
    migrationCompletedAt: new Date().toISOString()
  }));

} catch (error) {
  print("H18R7_RESULT:" + JSON.stringify({
    success: false,
    stage: "exception",
    message: String(error),
    database: dbName
  }));
  quit(2);
}

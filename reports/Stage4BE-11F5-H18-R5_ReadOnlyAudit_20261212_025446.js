"use strict";

const fs = require("fs");
const path = require("path");
const { MongoClient } = require(require.resolve("mongodb", { paths: [process.cwd()] }));

const apiRoot = process.cwd();
const envFile = path.join(apiRoot, ".env");
const reportFile = process.env.H18R5_REPORT_FILE;
const expectedDb = process.env.FORESTOS_H18R5_DB_CONFIRM;

function stop(message) {
  throw new Error(message);
}

function loadMongoUri() {
  if (process.env.MONGODB_URI && process.env.MONGODB_URI.trim()) {
    return process.env.MONGODB_URI.trim();
  }

  if (!fs.existsSync(envFile)) {
    stop("MONGODB_URI is not set and apps/api/.env does not exist.");
  }

  const lines = fs.readFileSync(envFile, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*MONGODB_URI\s*=\s*(.*?)\s*$/);
    if (!match) continue;

    let value = match[1].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (value) return value;
  }

  stop("MONGODB_URI was not found in apps/api/.env.");
}

function safeJson(value) {
  return JSON.stringify(value, (key, item) => {
    if (item && typeof item === "object" && item._bsontype === "ObjectId") {
      return item.toHexString();
    }
    if (item instanceof Date) return item.toISOString();
    if (typeof item === "bigint") return item.toString();
    return item;
  }, 2);
}

function normalize(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function addSection(lines, title) {
  lines.push("");
  lines.push("=".repeat(90));
  lines.push(title);
  lines.push("=".repeat(90));
}

async function main() {
  const uri = loadMongoUri();

  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    stop("MongoDB URI could not be parsed. Check its configuration without sharing it.");
  }

  const dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));

  if (!dbName) {
    stop("The MongoDB URI does not specify a database name. Audit stopped.");
  }

  if (/prod|production|live/i.test(dbName) || /prod|production/i.test(parsed.hostname)) {
    stop("Production-like database or host detected. This audit is restricted to development.");
  }

  if (!expectedDb || expectedDb !== dbName) {
    stop("Database confirmation does not exactly match the configured database name.");
  }

  const lines = [];
  const started = new Date();

  lines.push("FORESTOS — STAGE 4BE-11F5-H18-R5");
  lines.push("READ-ONLY FINANCIAL DATABASE READINESS AUDIT");
  lines.push("Generated: " + started.toISOString());
  lines.push("Database name: " + dbName);
  lines.push("Host: " + parsed.hostname);
  lines.push("Connection URI and credentials: NOT RECORDED");
  lines.push("Operation mode: READ ONLY");
  lines.push("No insert/update/delete/index/migration operations are included.");

  const client = new MongoClient(uri, {
    readPreference: "secondaryPreferred",
    serverSelectionTimeoutMS: 15000,
    connectTimeoutMS: 15000,
    maxPoolSize: 2
  });

  try {
    await client.connect();

    const db = client.db(dbName);
    const collectionDocs = await db.listCollections({}, { nameOnly: true }).toArray();
    const actualNames = collectionDocs.map(x => x.name).sort();

    addSection(lines, "1. DATABASE CONNECTION AND COLLECTION INVENTORY");
    lines.push("Connection: SUCCESS");
    lines.push("Database: " + dbName);
    lines.push("Collection count: " + actualNames.length);
    lines.push("Collections:");
    for (const name of actualNames) lines.push("  - " + name);

    const aliases = {
      cashflowplans: ["cashflowplans", "cashflowplan"],
      capitaldecisions: ["capitaldecisions", "capitaldecision"],
      financialreconciliations: ["financialreconciliations", "financialreconciliation"],
      financialinvestigations: ["financialinvestigations", "financialinvestigation"],
      financialinvestigationcases: ["financialinvestigationcases", "financialinvestigationcase"],
      statementimports: ["statementimports", "statementimport"],
      statementrows: ["statementrows", "statementrow"],
      financetransactions: ["financetransactions", "financetransaction"]
    };

    const actualByNormalized = new Map(actualNames.map(name => [normalize(name), name]));
    const resolved = {};

    for (const [logical, candidates] of Object.entries(aliases)) {
      let found = null;
      for (const candidate of candidates) {
        if (actualByNormalized.has(normalize(candidate))) {
          found = actualByNormalized.get(normalize(candidate));
          break;
        }
      }
      resolved[logical] = found;
    }

    addSection(lines, "2. FINANCIAL COLLECTION RESOLUTION");
    for (const [logical, actual] of Object.entries(resolved)) {
      lines.push(logical + " => " + (actual || "NOT FOUND — manual mapping may be required"));
    }

    const targets = [
      { collection: "cashflowplans", label: "Cashflow plans", fields: ["planCode"], scope: "organizationId + planCode", expected: "Tenant-scoped unique" },
      { collection: "capitaldecisions", label: "Capital decisions", fields: ["decisionCode"], scope: "organizationId + decisionCode", expected: "Tenant-scoped unique" },
      { collection: "financialreconciliations", label: "Financial reconciliations", fields: ["accountName", "month"], scope: "organizationId + accountName + month", expected: "Tenant-scoped unique" },
      { collection: "financialinvestigations", label: "Financial investigations", fields: ["investigationId"], scope: "Global UUID", expected: "Global unique UUID" },
      { collection: "financialinvestigationcases", label: "Financial investigation cases", fields: ["caseCode"], scope: "organizationId + caseCode", expected: "Tenant-scoped unique" },
      { collection: "statementimports", label: "Statement imports", fields: ["importId"], scope: "Global UUID", expected: "Global unique UUID" },
      { collection: "statementrows", label: "Statement rows", fields: ["importId", "rowNumber"], scope: "importId + rowNumber", expected: "Unique row per import" },
      { collection: "financetransactions", label: "Finance transactions", fields: ["transactionId"], scope: "organizationId + transactionId", expected: "Tenant-scoped unique" }
    ];

    addSection(lines, "3. COLLECTION COUNTS AND ORGANISATION ATTRIBUTION");

    for (const target of targets) {
      const actual = resolved[target.collection];
      lines.push("");
      lines.push("DOMAIN: " + target.label);

      if (!actual) {
        lines.push("STATUS: COLLECTION NOT RESOLVED");
        continue;
      }

      const collection = db.collection(actual);
      const total = await collection.countDocuments({});
      const missingOrg = await collection.countDocuments({
        $or: [
          { organizationId: { $exists: false } },
          { organizationId: null },
          { organizationId: "" }
        ]
      });

      lines.push("Collection: " + actual);
      lines.push("Total records: " + total);
      lines.push("Missing/empty organizationId: " + missingOrg);
      lines.push("Identifier fields: " + target.fields.join(", "));
      lines.push("Target uniqueness: " + target.scope);
      lines.push("Expected contract: " + target.expected);

      const indexes = await collection.listIndexes().toArray();
      lines.push("Existing indexes (" + indexes.length + "):");

      for (const index of indexes) {
        lines.push(safeJson({
          name: index.name,
          key: index.key,
          unique: index.unique === true,
          sparse: index.sparse === true,
          partialFilterExpression: index.partialFilterExpression || null,
          expireAfterSeconds: index.expireAfterSeconds ?? null
        }));
      }

      const match = {};
      for (const field of target.fields) {
        match[field] = { $exists: true, $nin: [null, ""] };
      }

      const groupKey = {};
      for (const field of target.fields) {
        groupKey[field] = "$" + field;
      }

      const globalDuplicates = await collection.aggregate([
        { $match: match },
        {
          $group: {
            _id: groupKey,
            count: { $sum: 1 },
            organizationIds: { $addToSet: { $ifNull: ["$organizationId", "<MISSING>"] } },
            recordIds: { $push: { $toString: "$_id" } }
          }
        },
        { $match: { count: { $gt: 1 } } },
        {
          $project: {
            _id: 1,
            count: 1,
            organizationIds: 1,
            recordIds: { $slice: ["$recordIds", 5] }
          }
        },
        { $limit: 100 }
      ]).toArray();

      const tenantGroupKey = { organizationId: "$organizationId" };
      for (const field of target.fields) tenantGroupKey[field] = "$" + field;

      const sameTenantDuplicates = await collection.aggregate([
        { $match: match },
        {
          $group: {
            _id: tenantGroupKey,
            count: { $sum: 1 },
            recordIds: { $push: { $toString: "$_id" } }
          }
        },
        { $match: { count: { $gt: 1 } } },
        {
          $project: {
            _id: 1,
            count: 1,
            recordIds: { $slice: ["$recordIds", 5] }
          }
        },
        { $limit: 100 }
      ]).toArray();

      const crossTenantDuplicates = globalDuplicates.filter(
        item => item.organizationIds && item.organizationIds.length > 1
      );

      lines.push("Duplicate groups across all records (first 100): " + globalDuplicates.length);
      lines.push(safeJson(globalDuplicates));
      lines.push("Duplicate groups within the same organisation (first 100): " + sameTenantDuplicates.length);
      lines.push(safeJson(sameTenantDuplicates));
      lines.push("Duplicate identifier groups spanning multiple organisations (first 100): " + crossTenantDuplicates.length);
      lines.push(safeJson(crossTenantDuplicates));
    }

    addSection(lines, "4. INDEX READINESS OBSERVATIONS");

    lines.push("This report lists the indexes currently visible to this database account.");
    lines.push("It does not assume schema declarations are deployed.");
    lines.push("Duplicate samples are capped at 100 groups per category.");
    lines.push("Missing organizationId records require an explicit legacy attribution policy.");
    lines.push("Global UUID identifiers are assessed separately from tenant natural keys.");
    lines.push("No index was created, dropped, rebuilt, or synchronized.");

    addSection(lines, "5. SAFETY AND EXECUTION SUMMARY");
    lines.push("MongoDB read operations only.");
    lines.push("No writes issued.");
    lines.push("No index modifications issued.");
    lines.push("No migrations issued.");
    lines.push("No schema synchronization issued.");
    lines.push("No credentials or connection URI recorded.");
    lines.push("Completed: " + new Date().toISOString());

    fs.writeFileSync(reportFile, lines.join("\r\n"), "utf8");

    console.log("H18-R5 READ-ONLY AUDIT COMPLETED.");
    console.log("Database: " + dbName);
    console.log("Collections discovered: " + actualNames.length);
    console.log("Report: " + reportFile);
    console.log("No database writes or index changes were performed.");
  } finally {
    await client.close();
  }
}

main().catch(error => {
  console.error("H18-R5 STOPPED: " + error.message);
  process.exitCode = 1;
});


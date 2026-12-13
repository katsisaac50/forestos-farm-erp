"use strict";

const fs = require("fs");
const path = require("path");
const { MongoClient } = require(
  require.resolve("mongodb", { paths: [process.cwd()] })
);

function getUri() {
  if (process.env.MONGODB_URI && process.env.MONGODB_URI.trim()) {
    return process.env.MONGODB_URI.trim();
  }

  const envFile = path.join(process.cwd(), ".env");
  if (!fs.existsSync(envFile)) {
    throw new Error("No MongoDB configuration found.");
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

  throw new Error("MONGODB_URI not found.");
}

async function main() {
  const uri = getUri();
  const expectedDb = "forestos";
  const parsed = new URL(uri);
  const actualDb = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));

  if (actualDb !== expectedDb) {
    throw new Error("Configured database does not match forestos. Stopped.");
  }

  if (/prod|production|live/i.test(actualDb) ||
      /prod|production/i.test(parsed.hostname)) {
    throw new Error("Production-like target detected. Stopped.");
  }

  const reportFile = process.env.H18R6_REPORT_FILE;
  const lines = [];

  lines.push("FORESTOS — H18-R6-R1");
  lines.push("READ-ONLY TRANSACTION INDEX DRIFT AUDIT");
  lines.push("Generated: " + new Date().toISOString());
  lines.push("Database: forestos");
  lines.push("Host: " + parsed.hostname);
  lines.push("Credentials: NOT RECORDED");
  lines.push("Operation: READ ONLY");

  const client = new MongoClient(uri, {
    readPreference: "secondaryPreferred",
    serverSelectionTimeoutMS: 15000,
    connectTimeoutMS: 15000,
    maxPoolSize: 2
  });

  try {
    await client.connect();
    const db = client.db(expectedDb);
    const collection = db.collection("financetransactions");

    lines.push("");
    lines.push("1. FINANCE TRANSACTION RECORDS");

    const records = await collection.find(
      {},
      {
        projection: {
          _id: 1,
          organizationId: 1,
          transactionId: 1
        }
      }
    ).toArray();

    lines.push("Record count: " + records.length);

    for (const record of records) {
      lines.push(JSON.stringify({
        _id: String(record._id),
        organizationId: record.organizationId == null
          ? null
          : String(record.organizationId),
        transactionId: record.transactionId == null
          ? null
          : String(record.transactionId)
      }));
    }

    lines.push("");
    lines.push("2. DEPLOYED FINANCE TRANSACTION INDEXES");

    const indexes = await collection.listIndexes().toArray();

    for (const index of indexes) {
      lines.push(JSON.stringify({
        name: index.name,
        key: index.key,
        unique: index.unique === true,
        sparse: index.sparse === true,
        partialFilterExpression: index.partialFilterExpression || null
      }));
    }

    lines.push("");
    lines.push("3. DATABASE AUDIT SAFETY");
    lines.push("Read operations only.");
    lines.push("No records modified.");
    lines.push("No indexes modified.");
    lines.push("No migrations executed.");

    fs.writeFileSync(reportFile, lines.join("\r\n"), "utf8");

    console.log("Database audit completed.");
    console.log("Transaction records inspected: " + records.length);
    console.log("Indexes inspected: " + indexes.length);
    console.log("Report: " + reportFile);
  } finally {
    await client.close();
  }
}

main().catch(error => {
  console.error("H18-R6-R1 STOPPED: " + error.message);
  process.exitCode = 1;
});

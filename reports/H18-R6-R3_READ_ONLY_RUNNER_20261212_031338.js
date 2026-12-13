const fs = require("fs");
const path = require("path");

async function main() {
  const uri = process.env.FORESTOS_AUDIT_MONGODB_URI;
  if (!uri) throw new Error("Audit connection variable is missing.");

  const mongodbPath = require.resolve("mongodb", { paths: [process.cwd()] });
  const { MongoClient } = require(mongodbPath);
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000
  });

  const targets = [
    "cashflowplans",
    "capitaldecisions",
    "financialreconciliations",
    "financialinvestigationcases",
    "investmentdecisions",
    "investmentscenarios",
    "financetransactions"
  ];

  const output = [];
  const add = (s = "") => output.push(String(s));

  try {
    await client.connect();
    const db = client.db();

    add("DATABASE CONNECTION: SUCCESS");
    add("DATABASE NAME: " + db.databaseName);
    add("No insert, update, delete, drop, createIndex, or migration command is used.");

    const existing = new Set(
      (await db.listCollections({}, { nameOnly: true }).toArray()).map(x => x.name)
    );

    for (const name of targets) {
      add("");
      add("=".repeat(80));
      add("COLLECTION: " + name);
      add("=".repeat(80));

      if (!existing.has(name)) {
        add("COLLECTION STATUS: NOT PRESENT");
        continue;
      }

      const collection = db.collection(name);
      const count = await collection.countDocuments({});
      const indexes = await collection.listIndexes().toArray();

      add("DOCUMENT COUNT: " + count);
      add("INDEX COUNT: " + indexes.length);
      add("DEPLOYED INDEXES:");

      for (const idx of indexes) {
        add(JSON.stringify({
          name: idx.name,
          key: idx.key,
          unique: idx.unique === true,
          sparse: idx.sparse === true,
          partialFilterExpression: idx.partialFilterExpression || null
        }));
      }

      if (count > 0) {
        const distribution = await collection.aggregate([
          {
            $group: {
              _id: {
                organizationId: {
                  $ifNull: ["$organizationId", "__MISSING_OR_NULL__"]
                }
              },
              count: { $sum: 1 }
            }
          },
          { $sort: { count: -1 } },
          { $limit: 100 }
        ]).toArray();

        add("ORGANIZATION DISTRIBUTION (maximum 100 groups):");
        for (const row of distribution) {
          add(JSON.stringify({
            organizationId: row._id.organizationId,
            count: row.count
          }));
        }

        const missingOrg = await collection.countDocuments({
          $or: [
            { organizationId: { $exists: false } },
            { organizationId: null },
            { organizationId: "" }
          ]
        });

        add("MISSING / NULL / EMPTY organizationId COUNT: " + missingOrg);
      } else {
        add("ORGANIZATION DISTRIBUTION: no documents to inspect.");
      }
    }

    add("");
    add("DATABASE AUDIT COMPLETE.");
    add("No database writes or index changes performed.");
  } finally {
    await client.close();
  }

  const reportPath = process.env.FORESTOS_AUDIT_REPORT;
  fs.writeFileSync(reportPath, output.join("\r\n"), "utf8");
}

main().catch(err => {
  // Do not print connection strings or environment variables.
  console.error("READ-ONLY DATABASE AUDIT FAILED: " + err.message);
  process.exitCode = 1;
});

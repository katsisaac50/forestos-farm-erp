#requires -Version 5.1
$ErrorActionPreference = "Stop"

Write-Host "`n========== STAGE4BE-11F5-H5-A4: NORMALIZED REFERENCE INTEGRITY AUDIT ==========" -ForegroundColor Cyan

$RepoRoot = (Get-Location).Path
$EnvFile = Join-Path $RepoRoot "apps\api\.env"
$MongoShell = Join-Path $env:LOCALAPPDATA "Programs\mongosh\mongosh.exe"

if (-not (Test-Path -LiteralPath $EnvFile)) { throw "API .env file not found: $EnvFile" }
if (-not (Test-Path -LiteralPath $MongoShell)) { throw "mongosh.exe not found: $MongoShell" }

$UriLine = Get-Content -LiteralPath $EnvFile |
    Where-Object { $_ -match '^\s*MONGODB_URI\s*=' } |
    Select-Object -First 1
if (-not $UriLine) { throw "MONGODB_URI was not found in apps\api\.env" }

$MongoUri = ($UriLine -replace '^\s*MONGODB_URI\s*=', '').Trim()
$MongoUri = $MongoUri.Trim('"').Trim("'")
if ([string]::IsNullOrWhiteSpace($MongoUri)) { throw "MONGODB_URI is empty." }

$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$OutputRoot = Join-Path $RepoRoot "reports\Stage4BE-11F5-H5-A4_$Stamp"
New-Item -ItemType Directory -Path $OutputRoot -Force | Out-Null
$JsPath = Join-Path $env:TEMP "forestos_h5a4_readonly_$Stamp.js"
$ReportPath = Join-Path $OutputRoot "normalized-reference-integrity-audit.txt"

$Js = @'
const names = db.getCollectionNames();
function exists(name) { return names.includes(name); }
function typeCounts(collection, field) {
  return db.getCollection(collection).aggregate([
    { $project: { valueType: { $type: "$" + field } } },
    { $group: { _id: "$valueType", count: { $sum: 1 } } },
    { $sort: { _id: 1 } }
  ]).toArray();
}
function printTypes(collection, field) {
  print(collection + "." + field + " BSON types:");
  for (const row of typeCounts(collection, field)) print("  " + row._id + " | " + row.count);
}
function normalizedMatchCount(localCollection, localField, foreignCollection) {
  const rows = db.getCollection(localCollection).aggregate([
    { $lookup: {
      from: foreignCollection,
      let: { localId: { $convert: { input: "$" + localField, to: "string", onError: null, onNull: null } } },
      pipeline: [
        { $match: { $expr: {
          $eq: [
            { $convert: { input: "$_id", to: "string", onError: null, onNull: null } },
            "$$localId"
          ]
        }}}
      ],
      as: "matched"
    }},
    { $group: {
      _id: null,
      total: { $sum: 1 },
      matched: { $sum: { $cond: [{ $gt: [{ $size: "$matched" }, 0] }, 1, 0] } }
    }}
  ]).toArray();
  return rows.length ? rows[0] : { total: 0, matched: 0 };
}
print("DATABASE: " + db.getName());
print("MODE: READ ONLY; BSON TYPE COUNTS AND NORMALIZED MATCH COUNTS ONLY");
print("");

const required = ["organizationmemberships", "users", "organizations"];
const missing = required.filter(n => !exists(n));
if (missing.length) {
  print("REQUIRED COLLECTIONS MISSING: " + missing.join(", "));
} else {
  print("1. BSON TYPE DISTRIBUTIONS:");
  printTypes("organizationmemberships", "userId");
  printTypes("users", "_id");
  printTypes("organizationmemberships", "organizationId");
  printTypes("organizations", "_id");

  print("");
  print("2. NORMALIZED REFERENCE MATCH COUNTS (IDs converted to strings for comparison):");
  const userResult = normalizedMatchCount("organizationmemberships", "userId", "users");
  const orgResult = normalizedMatchCount("organizationmemberships", "organizationId", "organizations");
  print("Membership -> user: total=" + userResult.total +
    " | matched=" + userResult.matched +
    " | unmatched=" + (userResult.total - userResult.matched));
  print("Membership -> organization: total=" + orgResult.total +
    " | matched=" + orgResult.matched +
    " | unmatched=" + (orgResult.total - orgResult.matched));

  print("");
  print("3. NORMALIZED DISTINCT REFERENCE COUNTS:");
  const memberUserRefs = db.organizationmemberships.aggregate([
    { $project: { normalized: { $convert: { input: "$userId", to: "string", onError: null, onNull: null } } } },
    { $match: { normalized: { $ne: null } } },
    { $group: { _id: "$normalized" } },
    { $count: "count" }
  ]).toArray();
  const actualUsers = db.users.aggregate([
    { $project: { normalized: { $convert: { input: "$_id", to: "string", onError: null, onNull: null } } } },
    { $match: { normalized: { $ne: null } } },
    { $group: { _id: "$normalized" } },
    { $count: "count" }
  ]).toArray();
  const memberOrgRefs = db.organizationmemberships.aggregate([
    { $project: { normalized: { $convert: { input: "$organizationId", to: "string", onError: null, onNull: null } } } },
    { $match: { normalized: { $ne: null } } },
    { $group: { _id: "$normalized" } },
    { $count: "count" }
  ]).toArray();
  const actualOrgs = db.organizations.aggregate([
    { $project: { normalized: { $convert: { input: "$_id", to: "string", onError: null, onNull: null } } } },
    { $match: { normalized: { $ne: null } } },
    { $group: { _id: "$normalized" } },
    { $count: "count" }
  ]).toArray();
  function countOf(rows) { return rows.length ? rows[0].count : 0; }
  print("Distinct normalized membership user references: " + countOf(memberUserRefs));
  print("Distinct normalized user document IDs: " + countOf(actualUsers));
  print("Distinct normalized membership organization references: " + countOf(memberOrgRefs));
  print("Distinct normalized organization document IDs: " + countOf(actualOrgs));
}
print("");
print("AUDIT COMPLETE. No identifier values or personal data were output.");
print("No database writes were performed.");
'@

try {
    [System.IO.File]::WriteAllText($JsPath, $Js, (New-Object System.Text.UTF8Encoding($false)))
    $Output = & $MongoShell $MongoUri --quiet $JsPath 2>&1
    $ExitCode = $LASTEXITCODE
    if ($ExitCode -ne 0) {
        throw "mongosh exited with code $ExitCode. Output: $($Output -join [Environment]::NewLine)"
    }

    $SafeOutput = @($Output | ForEach-Object { [string]$_ })
    $SafeOutput | Set-Content -LiteralPath $ReportPath -Encoding UTF8

    Write-Host "`n--- NORMALIZED REFERENCE AUDIT OUTPUT ---" -ForegroundColor Yellow
    $SafeOutput | ForEach-Object { Write-Host $_ }
    Write-Host "`nReport: $ReportPath" -ForegroundColor Green
    Write-Host "Read-only audit only. No source edits, database writes, staging, or commits." -ForegroundColor Green
}
finally {
    if (Test-Path -LiteralPath $JsPath) { Remove-Item -LiteralPath $JsPath -Force }
}

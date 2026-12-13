#requires -Version 5.1
$ErrorActionPreference = "Stop"

Write-Host "`n========== STAGE4BE-11F5-H5-A2: TENANT MEMBERSHIP AGGREGATE AUDIT ==========" -ForegroundColor Cyan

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
$OutputRoot = Join-Path $RepoRoot "reports\Stage4BE-11F5-H5-A2_$Stamp"
New-Item -ItemType Directory -Path $OutputRoot -Force | Out-Null
$JsPath = Join-Path $env:TEMP "forestos_h5a2_readonly_$Stamp.js"
$ReportPath = Join-Path $OutputRoot "tenant-membership-aggregate-audit.txt"

$Js = @'
const names = db.getCollectionNames();
function hasCollection(name) { return names.includes(name); }
function printShape(name) {
  if (!hasCollection(name)) { print(name + ": COLLECTION MISSING"); return; }
  const result = db.getCollection(name).aggregate([
    { $limit: 20 },
    { $project: { keys: { $map: { input: { $objectToArray: "$$ROOT" }, as: "kv", in: "$$kv.k" } } } },
    { $unwind: "$keys" },
    { $group: { _id: "$keys", sampleCount: { $sum: 1 } } },
    { $sort: { _id: 1 } }
  ]).toArray();
  print(name + " FIELD NAMES (up to 20 sample documents; no values):");
  for (const row of result) print("  " + row._id);
}
print("DATABASE: " + db.getName());
print("MODE: READ ONLY; AGGREGATED METADATA ONLY");
print("");
printShape("organizations");
print("");
printShape("organizationmemberships");
print("");
printShape("users");
print("");
if (hasCollection("organizationmemberships")) {
  print("MEMBERSHIP AGGREGATES BY organizationId:");
  const rows = db.organizationmemberships.aggregate([
    { $group: {
      _id: "$organizationId",
      membershipCount: { $sum: 1 },
      roleValues: { $addToSet: "$role" },
      rolesValues: { $addToSet: "$roles" },
      statusValues: { $addToSet: "$status" },
      activeValues: { $addToSet: "$isActive" }
    }},
    { $sort: { membershipCount: -1 } }
  ]).toArray();
  for (const row of rows) {
    print("organizationId=" + row._id +
      " | memberships=" + row.membershipCount +
      " | role=" + JSON.stringify(row.roleValues) +
      " | roles=" + JSON.stringify(row.rolesValues) +
      " | status=" + JSON.stringify(row.statusValues) +
      " | isActive=" + JSON.stringify(row.activeValues));
  }
}
print("");
if (hasCollection("organizations")) {
  print("ORGANIZATION STATUS AGGREGATES:");
  const rows = db.organizations.aggregate([
    { $group: {
      _id: { status: "$status", isActive: "$isActive", active: "$active" },
      count: { $sum: 1 }
    }},
    { $sort: { count: -1 } }
  ]).toArray();
  for (const row of rows) print(JSON.stringify(row));
}
print("");
if (hasCollection("users")) {
  print("USER STATUS AGGREGATES (NO USER IDENTIFIERS):");
  const rows = db.users.aggregate([
    { $group: {
      _id: { status: "$status", isActive: "$isActive", active: "$active" },
      count: { $sum: 1 }
    }},
    { $sort: { count: -1 } }
  ]).toArray();
  for (const row of rows) print(JSON.stringify(row));
}
print("");
print("AUDIT COMPLETE. No user names, emails, credentials, or document bodies were output.");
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

    Write-Host "`n--- AGGREGATE AUDIT OUTPUT ---" -ForegroundColor Yellow
    $SafeOutput | ForEach-Object { Write-Host $_ }
    Write-Host "`nReport: $ReportPath" -ForegroundColor Green
    Write-Host "Read-only audit only. No source edits, database writes, staging, or commits." -ForegroundColor Green
}
finally {
    if (Test-Path -LiteralPath $JsPath) { Remove-Item -LiteralPath $JsPath -Force }
}

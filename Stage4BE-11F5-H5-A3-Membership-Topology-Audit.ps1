#requires -Version 5.1
$ErrorActionPreference = "Stop"

Write-Host "`n========== STAGE4BE-11F5-H5-A3: MEMBERSHIP TOPOLOGY AUDIT ==========" -ForegroundColor Cyan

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
$OutputRoot = Join-Path $RepoRoot "reports\Stage4BE-11F5-H5-A3_$Stamp"
New-Item -ItemType Directory -Path $OutputRoot -Force | Out-Null
$JsPath = Join-Path $env:TEMP "forestos_h5a3_readonly_$Stamp.js"
$ReportPath = Join-Path $OutputRoot "membership-topology-audit.txt"

$Js = @'
const names = db.getCollectionNames();
function exists(name) { return names.includes(name); }
print("DATABASE: " + db.getName());
print("MODE: READ ONLY; AGGREGATED COUNTS ONLY");
print("");

if (!exists("organizationmemberships") || !exists("users") || !exists("organizations")) {
  print("REQUIRED COLLECTION MISSING; topology audit cannot continue.");
} else {
  const memberships = db.organizationmemberships;
  const users = db.users;
  const organizations = db.organizations;

  print("1. DISTINCT MEMBERSHIP USER COUNTS:");
  const distinctUsers = memberships.distinct("userId");
  print("Distinct userId values in membership collection: " + distinctUsers.length);
  print("Active users in users collection: " + users.countDocuments({ active: true }));
  print("All user documents: " + users.countDocuments({}));

  print("");
  print("2. MEMBERSHIP DISTRIBUTION PER USER (NO IDS):");
  const perUser = memberships.aggregate([
    { $group: {
      _id: "$userId",
      membershipCount: { $sum: 1 },
      organizationCount: { $addToSet: "$organizationId" },
      roleValues: { $addToSet: "$role" },
      statusValues: { $addToSet: "$status" }
    }},
    { $project: {
      _id: 0,
      membershipCount: 1,
      organizationCount: { $size: "$organizationCount" },
      roleValues: 1,
      statusValues: 1
    }},
    { $sort: { membershipCount: -1 } }
  ]).toArray();
  let idx = 0;
  for (const row of perUser) {
    idx++;
    print("User group " + idx +
      " | memberships=" + row.membershipCount +
      " | distinctOrganizations=" + row.organizationCount +
      " | roles=" + JSON.stringify(row.roleValues) +
      " | statuses=" + JSON.stringify(row.statusValues));
  }

  print("");
  print("3. ACTIVE MEMBERSHIP TOTALS:");
  print("Active memberships: " + memberships.countDocuments({ status: "active" }));
  print("Non-active memberships: " + memberships.countDocuments({ status: { $ne: "active" } }));

  print("");
  print("4. REFERENCE INTEGRITY COUNTS:");
  const missingUserRefs = memberships.aggregate([
    { $lookup: { from: "users", localField: "userId", foreignField: "_id", as: "matchedUser" } },
    { $match: { matchedUser: { $size: 0 } } },
    { $count: "count" }
  ]).toArray();
  const missingOrgRefs = memberships.aggregate([
    { $lookup: { from: "organizations", localField: "organizationId", foreignField: "_id", as: "matchedOrg" } },
    { $match: { matchedOrg: { $size: 0 } } },
    { $count: "count" }
  ]).toArray();
  print("Memberships with no matching user: " + (missingUserRefs.length ? missingUserRefs[0].count : 0));
  print("Memberships with no matching organization: " + (missingOrgRefs.length ? missingOrgRefs[0].count : 0));

  print("");
  print("5. MULTI-ORGANIZATION USER GROUP COUNT:");
  const multiOrg = perUser.filter(row => row.organizationCount > 1).length;
  print("User groups with memberships in more than one organization: " + multiOrg);
}
print("");
print("AUDIT COMPLETE. No IDs, names, emails, credentials, or document bodies were output.");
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

    Write-Host "`n--- MEMBERSHIP TOPOLOGY OUTPUT ---" -ForegroundColor Yellow
    $SafeOutput | ForEach-Object { Write-Host $_ }
    Write-Host "`nReport: $ReportPath" -ForegroundColor Green
    Write-Host "Read-only audit only. No source edits, database writes, staging, or commits." -ForegroundColor Green
}
finally {
    if (Test-Path -LiteralPath $JsPath) { Remove-Item -LiteralPath $JsPath -Force }
}

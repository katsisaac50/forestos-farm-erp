#requires -Version 5.1
$ErrorActionPreference = "Stop"

Write-Host "`n========== STAGE4BE-11F5-H5-A6: MEMBERSHIP PROVENANCE AUDIT ==========" -ForegroundColor Cyan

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
$OutputRoot = Join-Path $RepoRoot "reports\Stage4BE-11F5-H5-A6_$Stamp"
New-Item -ItemType Directory -Path $OutputRoot -Force | Out-Null
$JsPath = Join-Path $env:TEMP "forestos_h5a6_readonly_$Stamp.js"
$ReportPath = Join-Path $OutputRoot "membership-provenance-audit.txt"

$Js = @'
const names = db.getCollectionNames();
function exists(name) { return names.includes(name); }
function norm(v) {
  try { return v === null || v === undefined ? null : v.toString(); }
  catch (e) { return null; }
}
function fp(v, prefix) {
  const s = norm(v);
  if (!s) return prefix + "_NONE";
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return prefix + "_" + (h >>> 0).toString(16).padStart(8, "0");
}
function safeDate(v) {
  if (!v) return "(missing)";
  const d = new Date(v);
  return isNaN(d.getTime()) ? "(unparseable)" : d.toISOString();
}

print("DATABASE: " + db.getName());
print("MODE: READ ONLY; PERSONAL IDENTIFIERS MASKED");
print("");

const required = ["organizationmemberships", "users", "organizations"];
const missing = required.filter(n => !exists(n));
if (missing.length) {
  print("REQUIRED COLLECTIONS MISSING: " + missing.join(", "));
} else {
  const userIds = new Set(db.users.find({}, { _id: 1 }).toArray().map(d => norm(d._id)));
  const orgDocs = db.organizations.find({}, {
    _id: 1, name: 1, slug: 1, status: 1, createdAt: 1, updatedAt: 1, createdBy: 1
  }).toArray();
  const orgMap = new Map(orgDocs.map(d => [norm(d._id), d]));

  const docs = db.organizationmemberships.find(
    {},
    {
      _id: 1, userId: 1, organizationId: 1, role: 1, status: 1,
      addedBy: 1, createdAt: 1, updatedAt: 1
    }
  ).sort({ createdAt: 1 }).toArray();

  print("1. MEMBERSHIP PROVENANCE (user and actor references masked):");
  for (const d of docs) {
    const org = orgMap.get(norm(d.organizationId));
    const userMatch = userIds.has(norm(d.userId));
    print(
      "membership=" + fp(d._id, "MEMBERSHIP") +
      " | user=" + fp(d.userId, "USER_REF") +
      " | userMatch=" + (userMatch ? "MATCHED" : "UNMATCHED") +
      " | organization=" + (org ? ((org.name || "(no name)") + " [" + (org.slug || "(no slug)") + "]") : "UNMATCHED") +
      " | role=" + (d.role || "(missing)") +
      " | status=" + (d.status || "(missing)") +
      " | addedBy=" + fp(d.addedBy, "ACTOR_REF") +
      " | createdAt=" + safeDate(d.createdAt) +
      " | updatedAt=" + safeDate(d.updatedAt)
    );
  }

  print("");
  print("2. ORGANIZATION PROVENANCE:");
  for (const org of orgDocs) {
    print(
      (org.name || "(no name)") + " [" + (org.slug || "(no slug)") + "]" +
      " | status=" + (org.status || "(missing)") +
      " | createdAt=" + safeDate(org.createdAt) +
      " | updatedAt=" + safeDate(org.updatedAt) +
      " | createdBy=" + fp(org.createdBy, "ACTOR_REF")
    );
  }

  print("");
  print("3. MEMBERSHIP PROVENANCE COUNTS:");
  const unmatched = docs.filter(d => !userIds.has(norm(d.userId)));
  const matched = docs.filter(d => userIds.has(norm(d.userId)));
  print("Matched memberships: " + matched.length);
  print("Unmatched memberships: " + unmatched.length);
  print("Unmatched distinct user references: " + new Set(unmatched.map(d => norm(d.userId))).size);
  print("Unmatched memberships with addedBy populated: " + unmatched.filter(d => d.addedBy !== undefined && d.addedBy !== null && d.addedBy !== "").length);
  print("Unmatched memberships with createdAt populated: " + unmatched.filter(d => !!d.createdAt).length);
  print("Unmatched memberships with updatedAt populated: " + unmatched.filter(d => !!d.updatedAt).length);
}
print("");
print("AUDIT COMPLETE. Raw user IDs, actor IDs, membership IDs, emails and credentials were not output.");
print("Timestamps, role/status, organization name/slug and masked fingerprints only.");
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

    Write-Host "`n--- MEMBERSHIP PROVENANCE OUTPUT ---" -ForegroundColor Yellow
    $SafeOutput | ForEach-Object { Write-Host $_ }
    Write-Host "`nReport: $ReportPath" -ForegroundColor Green
    Write-Host "Read-only audit only. No source edits, database writes, staging, or commits." -ForegroundColor Green
}
finally {
    if (Test-Path -LiteralPath $JsPath) { Remove-Item -LiteralPath $JsPath -Force }
}

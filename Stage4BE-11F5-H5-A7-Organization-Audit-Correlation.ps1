#requires -Version 5.1
$ErrorActionPreference = "Stop"

Write-Host "`n========== STAGE4BE-11F5-H5-A7: ORGANIZATION AUDIT TRAIL CORRELATION ==========" -ForegroundColor Cyan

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
$OutputRoot = Join-Path $RepoRoot "reports\Stage4BE-11F5-H5-A7_$Stamp"
New-Item -ItemType Directory -Path $OutputRoot -Force | Out-Null
$JsPath = Join-Path $env:TEMP "forestos_h5a7_readonly_$Stamp.js"
$ReportPath = Join-Path $OutputRoot "organization-audit-correlation.txt"

$Js = @'
const names = db.getCollectionNames();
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
function date(v) {
  if (!v) return "(missing)";
  const d = new Date(v);
  return isNaN(d.getTime()) ? "(unparseable)" : d.toISOString();
}
print("DATABASE: " + db.getName());
print("MODE: READ ONLY; AUDIT PAYLOADS REDACTED");
print("");

if (!names.includes("organizationaudits")) {
  print("organizationaudits collection is missing.");
} else {
  const coll = db.organizationaudits;
  print("AUDIT COLLECTION COUNT: " + coll.countDocuments({}));
  print("AUDIT FIELD NAMES (up to 50 documents; field names only):");
  const fieldSet = new Set();
  coll.find({}, {}).limit(50).forEach(doc => Object.keys(doc).forEach(k => fieldSet.add(k)));
  for (const key of Array.from(fieldSet).sort()) print("  " + key);

  print("");
  print("AUDIT EVENTS (safe metadata only; no free-text summary or metadata payload):");
  const docs = coll.find({}, {}).sort({ createdAt: 1 }).limit(100).toArray();
  for (const d of docs) {
    const orgRef = d.organizationId || d.tenantId || d.orgId;
    const actorRef = d.actorId || d.userId || d.createdBy;
    const entityRef = d.entityId || d.resourceId || d.documentId;
    print(
      "event=" + fp(d._id, "AUDIT") +
      " | createdAt=" + date(d.createdAt || d.timestamp) +
      " | action=" + (d.action || d.event || d.operation || "(not exposed)") +
      " | entityType=" + (d.entityType || d.resourceType || d.module || "(not exposed)") +
      " | organizationRef=" + fp(orgRef, "ORG_REF") +
      " | actorRef=" + fp(actorRef, "ACTOR_REF") +
      " | entityRef=" + fp(entityRef, "ENTITY_REF")
    );
  }

  print("");
  print("AUDIT ACTION / ENTITY TYPE COUNTS:");
  const actionField = ["action", "event", "operation"].find(k => fieldSet.has(k));
  const entityField = ["entityType", "resourceType", "module"].find(k => fieldSet.has(k));
  if (actionField || entityField) {
    const group = {};
    for (const d of docs) {
      const key = (actionField ? (d[actionField] || "(missing)") : "(no action field)") +
        " | " +
        (entityField ? (d[entityField] || "(missing)") : "(no entity type field)");
      group[key] = (group[key] || 0) + 1;
    }
    for (const key of Object.keys(group).sort()) print("  " + key + " | " + group[key]);
  } else {
    print("No recognized action/entity type fields found in sampled audit records.");
  }
}
print("");
print("AUDIT COMPLETE. No raw identifiers, emails, free-text summaries, metadata payloads or credentials were output.");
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

    Write-Host "`n--- ORGANIZATION AUDIT CORRELATION OUTPUT ---" -ForegroundColor Yellow
    $SafeOutput | ForEach-Object { Write-Host $_ }
    Write-Host "`nReport: $ReportPath" -ForegroundColor Green
    Write-Host "Read-only audit only. No source edits, database writes, staging, or commits." -ForegroundColor Green
}
finally {
    if (Test-Path -LiteralPath $JsPath) { Remove-Item -LiteralPath $JsPath -Force }
}

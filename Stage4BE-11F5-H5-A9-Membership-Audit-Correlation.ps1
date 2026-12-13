[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

Write-Host "`n========== STAGE4BE-11F5-H5-A9: MEMBERSHIP/AUDIT CORRELATION ==========" -ForegroundColor Cyan
Write-Host "MODE: READ ONLY. No IDs, names, emails, free text, or credentials will be printed." -ForegroundColor Yellow

$RepoRoot = (Get-Location).Path
$ApiRoot = Join-Path $RepoRoot "apps\api"
$EnvPath = Join-Path $ApiRoot ".env"
$ReportRoot = Join-Path $RepoRoot "reports"
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$RunDir = Join-Path $ReportRoot ("Stage4BE-11F5-H5-A9_" + $Stamp)
$ReportPath = Join-Path $RunDir "membership-audit-correlation.txt"

if (-not (Test-Path -LiteralPath $ApiRoot -PathType Container)) {
    throw "Run this script from the ForestOS repository root. apps\api was not found."
}
if (-not (Test-Path -LiteralPath $EnvPath -PathType Leaf)) {
    throw "apps\api\.env was not found. No connection attempted."
}
New-Item -ItemType Directory -Path $RunDir -Force | Out-Null

$MongoShellCandidates = @(
    (Join-Path $env:LOCALAPPDATA "Programs\mongosh\mongosh.exe"),
    "C:\Program Files\MongoDB\mongosh\bin\mongosh.exe"
)
$MongoShell = $MongoShellCandidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $MongoShell) {
    $cmd = Get-Command mongosh.exe -ErrorAction SilentlyContinue
    if ($cmd) { $MongoShell = $cmd.Source }
}
if (-not $MongoShell) { throw "mongosh.exe was not found. No database connection attempted." }

# Read only the connection setting into process memory; never echo it.
$envLines = Get-Content -LiteralPath $EnvPath
$uriLine = $envLines | Where-Object { $_ -match '^\s*MONGODB_URI\s*=' } | Select-Object -First 1
if (-not $uriLine) { throw "MONGODB_URI setting was not found. No database connection attempted." }
$MongoUri = ($uriLine -replace '^\s*MONGODB_URI\s*=\s*', '').Trim()
$MongoUri = $MongoUri.Trim('"').Trim("'")
if ([string]::IsNullOrWhiteSpace($MongoUri)) { throw "MONGODB_URI is empty. No database connection attempted." }

$JsPath = Join-Path $RunDir "h5-a9-readonly.js"
$js = @'
var dbName = "forestos";
var d = db.getSiblingDB(dbName);
var memberships = d.getCollection("organizationmemberships");
var audits = d.getCollection("organizationaudits");

function norm(v) {
  if (v === null || v === undefined) return "";
  return String(v).toLowerCase();
}
function fingerprint(v) {
  var s = norm(v);
  if (!s) return "MISSING";
  // Stable, non-reversible display token for within-report grouping only.
  var h = 2166136261;
  for (var i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return "FP-" + (h >>> 0).toString(16).padStart(8, "0");
}
function dateMs(v) {
  var n = (v instanceof Date) ? v.getTime() : Date.parse(v);
  return isNaN(n) ? null : n;
}
function emit(s) { print(s); }

var mem = memberships.find({}, {
  _id: 1, organizationId: 1, userId: 1, role: 1, status: 1, createdAt: 1
}).toArray();

var ev = audits.find({ action: "membership_added" }, {
  _id: 1, organizationId: 1, action: 1, createdAt: 1, details: 1
}).toArray();

var usedAudit = {};
var matchedByMembershipId = 0;
var matchedByUserRoleOrg = 0;
var unmatchedMemberships = 0;
var unmatchedAuditEvents = 0;
var ambiguous = 0;
var exactUserRoleOrg = 0;
var timestampWithin2s = 0;
var timestampOutside2s = 0;
var missingTimestamp = 0;
var conflicts = 0;

emit("DATABASE: " + dbName);
emit("MODE: READ ONLY");
emit("MEMBERSHIP DOCUMENTS: " + mem.length);
emit("MEMBERSHIP-ADDED AUDIT EVENTS: " + ev.length);
emit("");
emit("PER-MEMBERSHIP CORRELATION (MASKED):");

mem.forEach(function(m, idx) {
  var org = norm(m.organizationId);
  var user = norm(m.userId);
  var role = norm(m.role);
  var mid = norm(m._id);
  var candidatesById = [];
  var candidatesByComposite = [];

  ev.forEach(function(a, ai) {
    var det = a.details || {};
    var sameOrg = norm(a.organizationId) === org;
    var sameMid = norm(det.membershipId) === mid;
    var sameUserRoleOrg = sameOrg &&
      norm(det.userId) === user &&
      norm(det.role) === role;

    if (sameOrg && sameMid) candidatesById.push({ a: a, ai: ai });
    if (sameUserRoleOrg) candidatesByComposite.push({ a: a, ai: ai });
  });

  var chosen = null;
  var method = "NONE";
  if (candidatesById.length === 1) {
    chosen = candidatesById[0]; method = "MEMBERSHIP_ID";
    matchedByMembershipId++;
  } else if (candidatesById.length > 1) {
    ambiguous++;
  } else if (candidatesByComposite.length === 1) {
    chosen = candidatesByComposite[0]; method = "ORG_USER_ROLE";
    matchedByUserRoleOrg++;
  } else if (candidatesByComposite.length > 1) {
    ambiguous++;
  }

  if (chosen) {
    usedAudit[chosen.ai] = true;
    var auditUser = norm((chosen.a.details || {}).userId);
    var auditRole = norm((chosen.a.details || {}).role);
    var auditOrg = norm(chosen.a.organizationId);
    if (auditUser === user && auditRole === role && auditOrg === org) exactUserRoleOrg++;

    var mt = dateMs(m.createdAt);
    var at = dateMs(chosen.a.createdAt);
    var delta = (mt === null || at === null) ? null : Math.abs(mt - at);
    if (delta === null) missingTimestamp++;
    else if (delta <= 2000) timestampWithin2s++;
    else timestampOutside2s++;

    var status = "MATCH";
    if (auditOrg !== org || auditUser !== user || auditRole !== role) {
      status = "FIELD_CONFLICT"; conflicts++;
    }
    emit("membership#" + (idx + 1) +
      " | user=" + fingerprint(user) +
      " | org=" + fingerprint(org) +
      " | role=" + (role || "MISSING") +
      " | audit=" + method +
      " | result=" + status +
      " | timestampDeltaMs=" + (delta === null ? "UNKNOWN" : delta));
  } else {
    unmatchedMemberships++;
    emit("membership#" + (idx + 1) +
      " | user=" + fingerprint(user) +
      " | org=" + fingerprint(org) +
      " | role=" + (role || "MISSING") +
      " | audit=NONE" +
      " | result=" + (ambiguous ? "UNMATCHED_OR_AMBIGUOUS" : "UNMATCHED"));
  }
});

for (var j = 0; j < ev.length; j++) {
  if (!usedAudit[j]) unmatchedAuditEvents++;
}

emit("");
emit("SUMMARY:");
emit("Matched by membershipId: " + matchedByMembershipId);
emit("Matched by organization+user+role fallback: " + matchedByUserRoleOrg);
emit("Unmatched membership documents: " + unmatchedMemberships);
emit("Unmatched membership audit events: " + unmatchedAuditEvents);
emit("Ambiguous match sets: " + ambiguous);
emit("Matches with exact org/user/role agreement: " + exactUserRoleOrg);
emit("Timestamp delta <= 2000 ms: " + timestampWithin2s);
emit("Timestamp delta > 2000 ms: " + timestampOutside2s);
emit("Missing/unparseable timestamps: " + missingTimestamp);
emit("Matched field conflicts: " + conflicts);
emit("");
emit("INTERPRETATION:");
if (conflicts > 0 || ambiguous > 0) {
  emit("HOLD: conflicts or ambiguous correlations require manual evidence review.");
} else if (unmatchedMemberships > 0 || unmatchedAuditEvents > 0) {
  emit("REVIEW: one or more records lack a one-to-one audit correlation.");
} else {
  emit("CORRELATION CHECK PASSED: all membership and membership-added audit records paired.");
}
emit("No database writes were performed.");
'@

[System.IO.File]::WriteAllText($JsPath, $js, (New-Object System.Text.UTF8Encoding($false)))

$stdoutPath = Join-Path $RunDir "mongosh-output.txt"
$stderrPath = Join-Path $RunDir "mongosh-errors.txt"
try {
    $output = & $MongoShell --quiet $MongoUri --file $JsPath 2> $stderrPath
    $exitCode = $LASTEXITCODE
    $output | Set-Content -LiteralPath $stdoutPath -Encoding UTF8
    if ($exitCode -ne 0) {
        throw "mongosh returned exit code $exitCode. Inspect the error report; do not share connection strings."
    }
    $report = @(
        "STAGE4BE-11F5-H5-A9: MEMBERSHIP/AUDIT CORRELATION",
        "Generated: $(Get-Date -Format o)",
        "Mode: READ ONLY",
        "",
        ($output | ForEach-Object { [string]$_ })
    )
    $report | Set-Content -LiteralPath $ReportPath -Encoding UTF8
    Write-Host "`n--- CORRELATION SUMMARY ---" -ForegroundColor Green
    $output | ForEach-Object { Write-Host $_ }
    Write-Host "`nReport: $ReportPath" -ForegroundColor Cyan
    Write-Host "No database writes, source edits, staging, or commits were performed." -ForegroundColor Green
}
finally {
    Remove-Item Env:\FORESTOS_UNUSED -ErrorAction SilentlyContinue
}

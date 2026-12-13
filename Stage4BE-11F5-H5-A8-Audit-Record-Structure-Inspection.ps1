#requires -Version 5.1
$ErrorActionPreference = "Stop"

Write-Host "`n========== STAGE4BE-11F5-H5-A8: AUDIT RECORD STRUCTURE INSPECTION ==========" -ForegroundColor Cyan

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
$OutputRoot = Join-Path $RepoRoot "reports\Stage4BE-11F5-H5-A8_$Stamp"
New-Item -ItemType Directory -Path $OutputRoot -Force | Out-Null
$JsPath = Join-Path $env:TEMP "forestos_h5a8_readonly_$Stamp.js"
$ReportPath = Join-Path $OutputRoot "audit-record-structure.txt"

$Js = @'
const names = db.getCollectionNames();
print("DATABASE: " + db.getName());
print("MODE: READ ONLY; STRUCTURE AND BSON TYPES ONLY");
if (!names.includes("organizationaudits")) {
  print("organizationaudits collection missing.");
} else {
  const docs = db.organizationaudits.find({}).sort({ createdAt: 1 }).toArray();
  print("AUDIT DOCUMENT COUNT: " + docs.length);
  const top = new Set();
  const nested = {};
  const types = {};
  function addNested(path, value) {
    if (value === null || value === undefined) {
      types[path] = types[path] || {};
      types[path]["null"] = (types[path]["null"] || 0) + 1;
      return;
    }
    const bsonType = Array.isArray(value) ? "array" :
      (value instanceof Date ? "date" : typeof value);
    types[path] = types[path] || {};
    types[path][bsonType] = (types[path][bsonType] || 0) + 1;
    if (typeof value === "object" && !Array.isArray(value) && !(value instanceof Date)) {
      nested[path] = nested[path] || new Set();
      Object.keys(value).forEach(k => nested[path].add(k));
    }
  }
  for (const doc of docs) {
    Object.keys(doc).forEach(k => {
      top.add(k);
      addNested(k, doc[k]);
    });
  }
  print("");
  print("TOP-LEVEL FIELD NAMES:");
  for (const k of Array.from(top).sort()) print("  " + k);
  print("");
  print("TOP-LEVEL BSON/JS TYPE COUNTS:");
  for (const k of Object.keys(types).sort()) print("  " + k + " | " + JSON.stringify(types[k]));
  print("");
  print("NESTED FIELD NAMES (VALUES OMITTED):");
  for (const path of Object.keys(nested).sort()) {
    print("  " + path + ": " + Array.from(nested[path]).sort().join(", "));
  }
  print("");
  print("SAFE EVENT CORRELATION:");
  for (const doc of docs) {
    const action = doc.action || "(missing)";
    const timestamp = doc.createdAt ? new Date(doc.createdAt).toISOString() : "(missing)";
    const detailsKeys = doc.details && typeof doc.details === "object" ? Object.keys(doc.details).sort() : [];
    const actorKeys = doc.actor && typeof doc.actor === "object" ? Object.keys(doc.actor).sort() : [];
    const reasonType = doc.reason === null ? "null" : typeof doc.reason;
    print("action=" + action +
      " | createdAt=" + timestamp +
      " | detailsKeys=" + (detailsKeys.join(",") || "(none)") +
      " | actorKeys=" + (actorKeys.join(",") || "(none)") +
      " | reasonType=" + reasonType);
  }
}
print("");
print("AUDIT COMPLETE. No field values, IDs, names, emails, free text, or credentials were output.");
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

    Write-Host "`n--- AUDIT RECORD STRUCTURE OUTPUT ---" -ForegroundColor Yellow
    $SafeOutput | ForEach-Object { Write-Host $_ }
    Write-Host "`nReport: $ReportPath" -ForegroundColor Green
    Write-Host "Read-only inspection only. No source edits, database writes, staging, or commits." -ForegroundColor Green
}
finally {
    if (Test-Path -LiteralPath $JsPath) { Remove-Item -LiteralPath $JsPath -Force }
}

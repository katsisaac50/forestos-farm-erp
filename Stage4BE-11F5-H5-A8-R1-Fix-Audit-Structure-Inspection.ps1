#requires -Version 5.1
$ErrorActionPreference = "Stop"

Write-Host "`n========== STAGE4BE-11F5-H5-A8-R1: AUDIT STRUCTURE INSPECTION REPAIR ==========" -ForegroundColor Cyan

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
$OutputRoot = Join-Path $RepoRoot "reports\Stage4BE-11F5-H5-A8-R1_$Stamp"
New-Item -ItemType Directory -Path $OutputRoot -Force | Out-Null
$JsPath = Join-Path $env:TEMP "forestos_h5a8r1_readonly_$Stamp.js"
$ReportPath = Join-Path $OutputRoot "audit-record-structure.txt"

$Js = @'
var collectionNames = db.getCollectionNames();
print("DATABASE: " + db.getName());
print("MODE: READ ONLY; STRUCTURE AND BSON TYPES ONLY");

if (collectionNames.indexOf("organizationaudits") < 0) {
  print("organizationaudits collection missing.");
} else {
  var auditDocs = db.getCollection("organizationaudits").find({}).sort({ createdAt: 1 }).toArray();
  print("AUDIT DOCUMENT COUNT: " + auditDocs.length);

  var topFields = {};
  var nestedFields = {};
  var typeCounts = {};

  for (var i = 0; i < auditDocs.length; i++) {
    var doc = auditDocs[i];
    var keys = Object.keys(doc);

    for (var j = 0; j < keys.length; j++) {
      var key = keys[j];
      topFields[key] = true;

      var value = doc[key];
      var typeName = value === null ? "null" :
        (value === undefined ? "undefined" :
        (Array.isArray(value) ? "array" :
        (value instanceof Date ? "date" : typeof value)));

      if (!typeCounts[key]) typeCounts[key] = {};
      if (!typeCounts[key][typeName]) typeCounts[key][typeName] = 0;
      typeCounts[key][typeName]++;

      if (value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date)) {
        if (!nestedFields[key]) nestedFields[key] = {};
        var nestedKeys = Object.keys(value);
        for (var k = 0; k < nestedKeys.length; k++) {
          nestedFields[key][nestedKeys[k]] = true;
        }
      }
    }
  }

  print("");
  print("TOP-LEVEL FIELD NAMES:");
  Object.keys(topFields).sort().forEach(function(k) { print("  " + k); });

  print("");
  print("TOP-LEVEL VALUE TYPE COUNTS:");
  Object.keys(typeCounts).sort().forEach(function(k) {
    print("  " + k + " | " + JSON.stringify(typeCounts[k]));
  });

  print("");
  print("NESTED FIELD NAMES (VALUES OMITTED):");
  Object.keys(nestedFields).sort().forEach(function(k) {
    print("  " + k + ": " + Object.keys(nestedFields[k]).sort().join(", "));
  });

  print("");
  print("SAFE EVENT CORRELATION:");
  for (var m = 0; m < auditDocs.length; m++) {
    var eventDoc = auditDocs[m];
    var eventAction = eventDoc.action || "(missing)";
    var eventTime = eventDoc.createdAt ? new Date(eventDoc.createdAt).toISOString() : "(missing)";
    var detailsKeys = eventDoc.details && typeof eventDoc.details === "object" ? Object.keys(eventDoc.details).sort() : [];
    var actorKeys = eventDoc.actor && typeof eventDoc.actor === "object" ? Object.keys(eventDoc.actor).sort() : [];
    var reasonType = eventDoc.reason === null ? "null" :
      (eventDoc.reason === undefined ? "undefined" : typeof eventDoc.reason);

    print("action=" + eventAction +
      " | createdAt=" + eventTime +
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

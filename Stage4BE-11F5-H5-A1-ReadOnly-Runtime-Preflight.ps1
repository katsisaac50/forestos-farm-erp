#requires -Version 5.1
$ErrorActionPreference = "Stop"

Write-Host "`n========== STAGE4BE-11F5-H5-A1: READ-ONLY RUNTIME PREFLIGHT ==========" -ForegroundColor Cyan

$RepoRoot = (Get-Location).Path
$ApiRoot = Join-Path $RepoRoot "apps\api"
$EnvFile = Join-Path $ApiRoot ".env"
$MongoShell = Join-Path $env:LOCALAPPDATA "Programs\mongosh\mongosh.exe"

if (-not (Test-Path -LiteralPath $EnvFile)) {
    throw "API .env file not found: $EnvFile"
}
if (-not (Test-Path -LiteralPath $MongoShell)) {
    throw "mongosh.exe not found at confirmed path: $MongoShell"
}

# Read MONGODB_URI without displaying or logging its value.
$UriLine = Get-Content -LiteralPath $EnvFile |
    Where-Object { $_ -match '^\s*MONGODB_URI\s*=' } |
    Select-Object -First 1

if (-not $UriLine) {
    throw "MONGODB_URI was not found in apps\api\.env"
}

$MongoUri = ($UriLine -replace '^\s*MONGODB_URI\s*=', '').Trim()
$MongoUri = $MongoUri.Trim('"').Trim("'")
if ([string]::IsNullOrWhiteSpace($MongoUri)) {
    throw "MONGODB_URI is empty."
}

$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$OutputRoot = Join-Path $RepoRoot "reports\Stage4BE-11F5-H5-A1_$Stamp"
New-Item -ItemType Directory -Path $OutputRoot -Force | Out-Null

$JsPath = Join-Path $env:TEMP "forestos_h5a1_readonly_$Stamp.js"
$ReportPath = Join-Path $OutputRoot "runtime-preflight.txt"

$Js = @'
const dbName = db.getName();
print("DATABASE: " + dbName);
print("MODE: READ ONLY");
print("");
const names = db.getCollectionNames().sort();
print("COLLECTION INVENTORY (counts only for relevant collections):");
for (const name of names) {
  if (/organization|membership|user|field_inspection|corrective_action/i.test(name)) {
    let count;
    try { count = db.getCollection(name).countDocuments({}); }
    catch (e) { count = "COUNT ERROR: " + e.message; }
    print(name + " | " + count);
  }
}
print("");
print("TARGET COLLECTION COUNTS:");
for (const name of ["field_inspections", "corrective_actions"]) {
  const exists = names.includes(name);
  const count = exists ? db.getCollection(name).countDocuments({}) : "COLLECTION MISSING";
  print(name + " | " + count);
}
print("");
print("PREFLIGHT COMPLETE. No individual documents were read or modified.");
'@

try {
    [System.IO.File]::WriteAllText(
        $JsPath,
        $Js,
        (New-Object System.Text.UTF8Encoding($false))
    )

    $Output = & $MongoShell $MongoUri --quiet $JsPath 2>&1
    $ExitCode = $LASTEXITCODE

    if ($ExitCode -ne 0) {
        throw "mongosh exited with code $ExitCode. Output: $($Output -join [Environment]::NewLine)"
    }

    $SafeOutput = @($Output | ForEach-Object { [string]$_ })
    $SafeOutput | Set-Content -LiteralPath $ReportPath -Encoding UTF8

    Write-Host "`n--- READ-ONLY DATABASE INVENTORY ---" -ForegroundColor Yellow
    $SafeOutput | ForEach-Object { Write-Host $_ }

    Write-Host "`nReport: $ReportPath" -ForegroundColor Green
    Write-Host "No database writes, source edits, staging, or commits were performed." -ForegroundColor Green
}
finally {
    if (Test-Path -LiteralPath $JsPath) {
        Remove-Item -LiteralPath $JsPath -Force
    }
}

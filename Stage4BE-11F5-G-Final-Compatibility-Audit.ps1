# Stage4BE-11F5-G - final tenant security and compatibility audit (read-only)
$ErrorActionPreference = "Stop"
$Root = (Get-Location).Path
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$ReportDir = Join-Path $Root "reports"
New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null
$Report = Join-Path $ReportDir "ForestOS_Stage4BE-11F5-G_$Stamp.txt"
Start-Transcript -Path $Report -Force | Out-Null

function Write-Section([string]$Title) {
  Write-Host "`n========== $Title ==========" -ForegroundColor Cyan
}
function Dump-File([string]$Path) {
  Write-Host "`n--- $Path ---" -ForegroundColor Yellow
  if (!(Test-Path -LiteralPath $Path)) { Write-Host "[MISSING]"; return }
  $n = 0
  Get-Content -LiteralPath $Path | ForEach-Object { $n++; "{0,5}: {1}" -f $n, $_ }
}
try {
  if (!(Test-Path "apps\api\package.json")) { throw "Run from ForestOS repository root." }
  Write-Section "STAGE4BE-11F5-G: FINAL COMPATIBILITY AUDIT"
  Write-Host "READ ONLY - NO SOURCE CHANGES - NO DATABASE ACCESS - NO GIT MUTATIONS"

  Write-Section "1. FIELD INSPECTIONS IMPLEMENTATION"
  @(
    "apps\api\src\field-inspections\field-inspections.controller.ts",
    "apps\api\src\field-inspections\field-inspections.service.ts",
    "apps\api\src\field-inspections\field-inspection.schema.ts",
    "apps\api\src\field-inspections\field-inspections.module.ts"
  ) | ForEach-Object { Dump-File $_ }

  Write-Section "2. CORRECTIVE ACTIONS IMPLEMENTATION"
  @(
    "apps\api\src\corrective-actions\corrective-actions.controller.ts",
    "apps\api\src\corrective-actions\corrective-actions.service.ts",
    "apps\api\src\corrective-actions\corrective-action.schema.ts",
    "apps\api\src\corrective-actions\corrective-actions.module.ts"
  ) | ForEach-Object { Dump-File $_ }

  Write-Section "3. AUTHENTICATED USER IDENTITY SOURCES"
  $AuthFiles = @(
    "apps\api\src\auth\jwt.strategy.ts",
    "apps\api\src\auth\auth.service.ts",
    "apps\api\src\auth\auth.controller.ts",
    "apps\api\src\auth\jwt-auth.guard.ts"
  )
  foreach ($f in $AuthFiles) { if (Test-Path $f) { Dump-File $f } }
  Write-Host "`n--- Auth identity property references ---"
  Get-ChildItem "apps\api\src\auth" -Recurse -File -Include *.ts |
    Select-String -Pattern "email|username|sub:|userId|validate\(" |
    Select-Object -First 120 Path,LineNumber,Line

  Write-Section "4. FRONTEND ASSIGNMENT CONTRACT"
  $FrontFiles = @(
    "apps\web\src\app\(app)\field-inspections\page.tsx",
    "apps\web\src\app\(app)\corrective-actions\page.tsx",
    "apps\web\src\app\(app)\operations-intelligence\page.tsx",
    "apps\web\src\app\(app)\worker-accountability\page.tsx"
  )
  foreach ($f in $FrontFiles) { if (Test-Path -LiteralPath $f) { Dump-File $f } }
  Write-Host "`n--- Assignment-related references across frontend ---"
  Get-ChildItem "apps\web\src" -Recurse -File -Include *.ts,*.tsx |
    Select-String -Pattern "assignedTo|workerEmail|username|user\.email|user\.username" |
    Select-Object -First 180 Path,LineNumber,Line

  Write-Section "5. TENANT HELPER AND AUDIT CONTRACT"
  @(
    "apps\api\src\organizations\organization-context.ts",
    "apps\api\src\organizations\organization-scope.ts",
    "apps\api\src\audit\audit.service.ts",
    "apps\api\src\common\unit-of-work.ts"
  ) | ForEach-Object { Dump-File $_ }

  Write-Section "6. SCHEMA COMPATIBILITY AND LEGACY POLICY"
  Write-Host "Check organizationId declaration, required/optional status, indexes, and whether a migration/backfill exists."
  Get-ChildItem "apps\api\src\field-inspections","apps\api\src\corrective-actions" -Recurse -File -Include *.ts |
    Select-String -Pattern "organizationId|index:|required:|findById|findOne|find\(|create\(|save\(|recordForTenant|unitOfWork" |
    Select-Object Path,LineNumber,Line
  Write-Host "`n--- Explicit migration/backfill references in these modules ---"
  Get-ChildItem "apps\api\src\field-inspections","apps\api\src\corrective-actions" -Recurse -File -Include *.ts |
    Select-String -Pattern "backfill|migration|legacy|organizationId.*updateMany|updateMany.*organizationId" |
    Select-Object Path,LineNumber,Line

  Write-Section "7. READ-ONLY GIT BASELINE"
  git status --short
  Write-Host "`n--- Staged paths ---"
  git diff --cached --name-only
  Write-Host "`n--- Target module diff summary ---"
  git diff --stat -- apps/api/src/field-inspections apps/api/src/corrective-actions

  Write-Section "8. SAFETY DECLARATION"
  Write-Host "[PASS] No source files edited."
  Write-Host "[PASS] No database connection or database operation attempted."
  Write-Host "[PASS] No files staged, committed, reset, cleaned, checked out, or deleted."
  Write-Host "`nAudit report: $Report"
}
catch {
  Write-Host "`n[FAIL] $($_.Exception.Message)" -ForegroundColor Red
  throw
}
finally { Stop-Transcript | Out-Null }
Write-Host "`nReport: $Report"

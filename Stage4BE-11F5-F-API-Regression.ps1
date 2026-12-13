# Stage4BE-11F5-F - full API regression, production build and whitespace check
$ErrorActionPreference = "Stop"
$Root = (Get-Location).Path
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$ReportDir = Join-Path $Root "reports"
New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null
$Report = Join-Path $ReportDir "ForestOS_Stage4BE-11F5-F_$Stamp.txt"
Start-Transcript -Path $Report -Force | Out-Null
try {
  Write-Host "========== STAGE4BE-11F5-F: FULL API REGRESSION ==========" -ForegroundColor Cyan
  if (!(Test-Path "apps\api\package.json")) { throw "Run from ForestOS repository root." }

  Write-Host "`n--- 1. Full API Jest suite ---" -ForegroundColor Yellow
  npm --prefix apps/api test -- --runInBand
  if ($LASTEXITCODE -ne 0) { throw "Full API Jest suite failed." }
  Write-Host "[PASS] Full API Jest suite." -ForegroundColor Green

  Write-Host "`n--- 2. API production build ---" -ForegroundColor Yellow
  npm --prefix apps/api run build
  if ($LASTEXITCODE -ne 0) { throw "API production build failed." }
  Write-Host "[PASS] API production build." -ForegroundColor Green

  Write-Host "`n--- 3. Git whitespace validation (read-only) ---" -ForegroundColor Yellow
  git diff --check
  if ($LASTEXITCODE -ne 0) { throw "git diff --check failed." }
  git diff --cached --check
  if ($LASTEXITCODE -ne 0) { throw "git diff --cached --check failed." }
  Write-Host "[PASS] Working-tree and index whitespace checks." -ForegroundColor Green

  Write-Host "`n--- 4. Changed target files ---" -ForegroundColor Yellow
  git status --short -- apps/api/src/field-inspections apps/api/src/corrective-actions
  Write-Host "`n[PASS] Stage4BE-11F5-F completed. No files staged or committed by this script." -ForegroundColor Green
}
catch {
  Write-Host "`n[FAIL] $($_.Exception.Message)" -ForegroundColor Red
  throw
}
finally { Stop-Transcript | Out-Null }
Write-Host "`nReport: $Report"

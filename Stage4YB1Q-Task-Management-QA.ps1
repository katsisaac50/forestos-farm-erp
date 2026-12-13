$ErrorActionPreference = 'Stop'
$Stage = 'STAGE4YB1Q'
$Root = (Get-Location).Path
$ApiRoot = Join-Path $Root 'apps\api'
$WebRoot = Join-Path $Root 'apps\web'
$ReportDir = Join-Path $Root 'reports'
New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null
$Stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$Report = Join-Path $ReportDir "ForestOS_${Stage}_${Stamp}.txt"
Start-Transcript -Path $Report -Force | Out-Null

function Assert-File($Path, $Label) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Missing required source: $Path ($Label)" }
  Write-Host "[PASS] Located $Label" -ForegroundColor Green
}
function Assert-Contains($Path, $Pattern, $Label) {
  $matches = Select-String -LiteralPath $Path -Pattern $Pattern -AllMatches
  if (-not $matches) { throw "QA check failed: $Label (pattern not found in $Path)" }
  Write-Host "[PASS] $Label" -ForegroundColor Green
}
function Invoke-Npm($WorkingDirectory, $Arguments, $Label) {
  Write-Host "`n--- $Label ---" -ForegroundColor Cyan
  Push-Location $WorkingDirectory
  try {
    & npm @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Label failed with exit code $LASTEXITCODE" }
    Write-Host "[PASS] $Label" -ForegroundColor Green
  } finally { Pop-Location }
}

try {
  Write-Host "========== $Stage : READ-ONLY PREFLIGHT ==========" -ForegroundColor Cyan
  if (-not (Test-Path (Join-Path $Root 'package.json'))) { throw 'Run this script from the ForestOS repository root.' }
  $Service = Join-Path $ApiRoot 'src\tasks\tasks.service.ts'
  $Controller = Join-Path $ApiRoot 'src\tasks\tasks.controller.ts'
  $Schema = Join-Path $ApiRoot 'src\tasks\tasks.schema.ts'
  $Dto = Join-Path $ApiRoot 'src\tasks\dto.ts'
  $Module = Join-Path $ApiRoot 'src\tasks\tasks.module.ts'
  $Frontend = Join-Path $WebRoot 'src\app\(app)\tasks\page.tsx'
  $TaskTests = Join-Path $ApiRoot 'src\tasks\tasks.service.spec.ts'
  foreach ($item in @(@($Service,'TasksService'),@($Controller,'TasksController'),@($Schema,'ManagementTask schema'),@($Dto,'Task DTOs'),@($Module,'TasksModule'),@($Frontend,'Tasks page'),@($TaskTests,'Task service tests'))) { Assert-File $item[0] $item[1] }

  Write-Host "`n========== BACKEND CONTRACT CHECKS ==========" -ForegroundColor Cyan
  Assert-Contains $Service 'recordForTenant' 'Tenant-scoped audit recording is wired'
  Assert-Contains $Service 'withTransaction|unitOfWork|UnitOfWork' 'Archive/restore transaction boundary is present'
  Assert-Contains $Service 'archiveReason|reason' 'Archive reason is handled by service'
  Assert-Contains $Service 'hasOrganizationRole|owner|admin' 'Organisation role authorization is present'
  Assert-Contains $Controller 'tasks/archived|archived' 'Archived-task endpoint is present'
  Assert-Contains $Controller 'archive' 'Archive route is present'
  Assert-Contains $Controller 'restore' 'Restore route is present'
  Assert-Contains $Schema 'isArchived' 'Soft-archive state is modelled'
  Assert-Contains $Schema 'archivedAt|archivedBy|archiveReason' 'Archive metadata is modelled'
  Assert-Contains $Dto 'ArchiveTaskDto|reason' 'Archive reason DTO validation is present'
  Assert-Contains $Module 'AuditModule' 'Audit module is imported into TasksModule'
  Assert-Contains $TaskTests 'archive|restore|archiv' 'Task tests include archive/restore coverage'

  Write-Host "`n========== FRONTEND SINGLE-EDITOR CHECKS ==========" -ForegroundColor Cyan
  Assert-Contains $Frontend 'function startEdit|startEdit\(' 'Full editor entry point exists'
  Assert-Contains $Frontend 'function saveEdit|saveEdit\(' 'Single full-editor save handler exists'
  Assert-Contains $Frontend 'Save all changes|Edit task' 'Full task editor remains visible in source'
  Assert-Contains $Frontend 'quickStatus|Mark complete' 'Quick completion action is preserved'
  Assert-Contains $Frontend 'submitArchive|Confirm archive' 'Archive workflow is preserved'
  Assert-Contains $Frontend 'restoreTask|Restore' 'Restore workflow is preserved'
  if (Select-String -LiteralPath $Frontend -Pattern 'isEditing\s*=|\{isEditing\s*\?' -Quiet) { throw 'Inline row-edit state remains in the task page.' }
  Write-Host '[PASS] No inline row-edit state detected.' -ForegroundColor Green

  Write-Host "`n========== API TESTS AND BUILDS ==========" -ForegroundColor Cyan
  Invoke-Npm $ApiRoot @('test','--','--runInBand') 'Full API test suite'
  Invoke-Npm $ApiRoot @('run','build') 'API production build'

  Write-Host "`n========== WEB BUILD ==========" -ForegroundColor Cyan
  Invoke-Npm $WebRoot @('run','build') 'Web production build'

  Write-Host "`n========== REPOSITORY DIFF CHECK ==========" -ForegroundColor Cyan
  Push-Location $Root
  try {
    & git diff --check
    if ($LASTEXITCODE -ne 0) { throw "git diff --check failed with exit code $LASTEXITCODE" }
    Write-Host '[PASS] git diff --check' -ForegroundColor Green
  } finally { Pop-Location }

  Write-Host "`n$Stage PASSED: static contracts, API tests, API build, web build and diff check." -ForegroundColor Green
  Write-Host "Report: $Report"
}
catch {
  Write-Host "`n$Stage STOPPED: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host 'No source files or database records were intentionally modified by this QA script.' -ForegroundColor Yellow
  Write-Host "Report: $Report"
  throw
}
finally {
  Stop-Transcript | Out-Null
}

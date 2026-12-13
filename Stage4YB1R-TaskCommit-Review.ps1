$ErrorActionPreference = 'Stop'
$RepoRoot = (Get-Location).Path
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$reportDir = Join-Path $RepoRoot 'reports'
New-Item -ItemType Directory -Force -Path $reportDir | Out-Null
$report = Join-Path $reportDir "ForestOS_Stage4YB1R_TaskCommit_Review_$stamp.txt"
Start-Transcript -Path $report -Force | Out-Null
try {
  Write-Host "========== STAGE4YB1R TASK COMMIT REVIEW (READ ONLY) ==========" -ForegroundColor Cyan
  Write-Host "Working directory: $RepoRoot"
  Write-Host "Repository root:"
  git rev-parse --show-toplevel
  if ($LASTEXITCODE -ne 0) { throw 'Current directory is not inside a Git repository.' }
  Write-Host "Branch and HEAD:"
  git status --short --branch
  git log -1 --format="%h %d %s"
  Write-Host "`n--- Focused Task Management tracked diffs ---" -ForegroundColor Yellow
  $tracked = @(
    'apps/api/src/tasks/dto.ts',
    'apps/api/src/tasks/tasks.controller.ts',
    'apps/api/src/tasks/tasks.module.ts',
    'apps/api/src/tasks/tasks.schema.ts',
    'apps/api/src/tasks/tasks.service.ts',
    'apps/web/src/app/(app)/tasks/page.tsx'
  )
  foreach ($path in $tracked) {
    Write-Host "`n### $path" -ForegroundColor Green
    git diff --no-ext-diff -- $path
    if ($LASTEXITCODE -ne 0) { throw "git diff failed for $path" }
  }
  Write-Host "`n--- Shared dependency diffs (review whether task changes rely on these) ---" -ForegroundColor Yellow
  $shared = @(
    'apps/web/src/lib/api.ts',
    'apps/web/src/lib/session-context.tsx',
    'apps/web/src/components/NavSidebar.tsx',
    'apps/web/src/app/globals.css',
    'apps/api/src/organizations/organizations.module.ts',
    'apps/api/src/accounting/accounting.controller.ts'
  )
  foreach ($path in $shared) {
    Write-Host "`n### $path" -ForegroundColor Green
    git diff --no-ext-diff -- $path
    if ($LASTEXITCODE -ne 0) { throw "git diff failed for $path" }
  }
  Write-Host "`n--- Required untracked Task Management source/test files ---" -ForegroundColor Yellow
  $untracked = @(
    'apps/api/src/tasks/task-sequence.schema.ts',
    'apps/api/src/tasks/tasks.service.spec.ts'
  )
  foreach ($path in $untracked) {
    Write-Host "`n### $path" -ForegroundColor Green
    if (Test-Path -LiteralPath $path) { Get-Content -LiteralPath $path } else { Write-Warning "Not found: $path" }
  }
  Write-Host "`n--- Task-related status only ---" -ForegroundColor Yellow
  git status --short -- 'apps/api/src/tasks' 'apps/web/src/app/(app)/tasks/page.tsx' 'apps/web/src/lib/api.ts' 'apps/web/src/lib/session-context.tsx' 'apps/web/src/components/NavSidebar.tsx' 'apps/web/src/app/globals.css' 'apps/api/src/organizations/organizations.module.ts' 'apps/api/src/accounting/accounting.controller.ts'
  Write-Host "`n--- Integrity checks ---" -ForegroundColor Yellow
  git diff --check
  if ($LASTEXITCODE -ne 0) { throw 'Tracked diff integrity check failed.' }
  Write-Host '[PASS] git diff --check'
  Write-Host "`nREAD-ONLY REVIEW COMPLETE. No files staged, modified, or committed."
  Write-Host "Report: $report"
}
finally { Stop-Transcript | Out-Null }

[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$RepoRoot = (Get-Location).Path
$Timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$ReportDir = Join-Path $RepoRoot "reports"
New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null
$ReportPath = Join-Path $ReportDir "ForestOS_Stage4YB1R_TaskOnly_Staging_$Timestamp.txt"
$TranscriptPath = Join-Path $ReportDir "ForestOS_Stage4YB1R_TaskOnly_Staging_$Timestamp.transcript.txt"

$Expected = @(
    "apps/api/src/tasks/dto.ts",
    "apps/api/src/tasks/tasks.controller.ts",
    "apps/api/src/tasks/tasks.module.ts",
    "apps/api/src/tasks/tasks.schema.ts",
    "apps/api/src/tasks/tasks.service.ts",
    "apps/api/src/tasks/task-sequence.schema.ts",
    "apps/api/src/tasks/tasks.service.spec.ts",
    "apps/web/src/app/(app)/tasks/page.tsx"
)

Start-Transcript -Path $TranscriptPath -Force | Out-Null
try {
    Write-Host "========== STAGE4YB1R: TASK-ONLY STAGING ==========" -ForegroundColor Cyan
    $Root = (& git rev-parse --show-toplevel 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) { throw "Not inside a Git repository: $Root" }
    if ([IO.Path]::GetFullPath($Root) -ne [IO.Path]::GetFullPath($RepoRoot)) {
        throw "Run this script from the repository root. Git root is $Root"
    }

    Write-Host "`n--- Branch and HEAD ---"
    & git branch --show-current
    if ($LASTEXITCODE -ne 0) { throw "Unable to read current branch." }
    & git log -1 --oneline --decorate
    if ($LASTEXITCODE -ne 0) { throw "Unable to read HEAD commit." }

    Write-Host "`n--- Ensure index is clean before staging ---"
    $StagedBefore = @(& git diff --cached --name-only)
    if ($LASTEXITCODE -ne 0) { throw "Unable to inspect Git index." }
    if ($StagedBefore.Count -gt 0) {
        Write-Host "Already-staged files:"
        $StagedBefore | ForEach-Object { Write-Host "  $_" }
        throw "Index is not empty. Nothing was staged by this script. Review existing staged changes first."
    }

    Write-Host "`n--- Verify required Task Management files ---"
    foreach ($path in $Expected) {
        if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot $path) -PathType Leaf)) {
            throw "Required Task Management file is missing: $path"
        }
        Write-Host "[OK] $path"
    }

    Write-Host "`n--- Stage only the eight explicit Task Management paths ---"
    & git add -- $Expected
    if ($LASTEXITCODE -ne 0) { throw "git add failed." }

    $StagedNow = @(& git diff --cached --name-only)
    if ($LASTEXITCODE -ne 0) { throw "Unable to verify staged paths." }

    $Unexpected = @($StagedNow | Where-Object { $Expected -notcontains $_ })
    $Missing = @($Expected | Where-Object { $StagedNow -notcontains $_ })
    if ($Unexpected.Count -gt 0 -or $Missing.Count -gt 0) {
        Write-Host "Unexpected staged paths: $($Unexpected -join ', ')" -ForegroundColor Red
        Write-Host "Missing staged paths: $($Missing -join ', ')" -ForegroundColor Red
        throw "Staged path verification failed. Do not commit; inspect the index."
    }

    Write-Host "`n--- Staged change summary ---"
    & git diff --cached --stat
    if ($LASTEXITCODE -ne 0) { throw "Unable to produce staged diff summary." }

    Write-Host "`n--- Staged diff integrity ---"
    & git diff --cached --check
    if ($LASTEXITCODE -ne 0) { throw "Staged diff integrity check failed." }

    Write-Host "`n--- Exact staged paths ---"
    $StagedNow | ForEach-Object { Write-Host "STAGED: $_" }

    Write-Host "`n--- Remaining unstaged tracked changes ---"
    & git diff --name-only
    if ($LASTEXITCODE -ne 0) { throw "Unable to inspect remaining unstaged changes." }

    Write-Host "`n--- Remaining untracked files ---"
    & git ls-files --others --exclude-standard
    if ($LASTEXITCODE -ne 0) { throw "Unable to inspect untracked files." }

    Write-Host "`n[PASS] Only the eight specified Task Management files are staged."
    Write-Host "[IMPORTANT] No commit was created. Review this report before committing."
    Write-Host "Report: $ReportPath"
}
catch {
    Write-Host "[STOP] $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally {
    Stop-Transcript | Out-Null
    if (Test-Path -LiteralPath $TranscriptPath) {
        Copy-Item -LiteralPath $TranscriptPath -Destination $ReportPath -Force
    }
}

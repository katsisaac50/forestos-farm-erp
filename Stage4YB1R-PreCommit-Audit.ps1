[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$reportDir = Join-Path (Get-Location).Path 'reports'
$null = New-Item -ItemType Directory -Force -Path $reportDir
$report = Join-Path $reportDir "ForestOS_Stage4YB1R_PreCommit_Audit_$stamp.txt"
Start-Transcript -Path $report -Force | Out-Null
try {
    Write-Host "`n========== STAGE4YB1R: PRE-COMMIT AUDIT ==========" -ForegroundColor Cyan
    $root = (& git rev-parse --show-toplevel 2>$null)
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($root)) { throw 'Current directory is not inside a Git repository.' }
    Set-Location $root
    Write-Host "Repository: $root" -ForegroundColor Green
    Write-Host "Branch:" -ForegroundColor Yellow
    git branch --show-current
    if ($LASTEXITCODE -ne 0) { throw 'Unable to read current branch.' }

    Write-Host "`n--- Latest commit ---" -ForegroundColor Yellow
    git log -1 --oneline
    if ($LASTEXITCODE -ne 0) { throw 'Unable to read latest commit.' }

    Write-Host "`n--- Working tree status (porcelain) ---" -ForegroundColor Yellow
    $status = @(git status --short --untracked-files=all)
    if ($LASTEXITCODE -ne 0) { throw 'git status failed.' }
    if ($status.Count -eq 0) { Write-Host '[CLEAN] No pending changes.' -ForegroundColor Green }
    else { $status | ForEach-Object { Write-Host $_ } }

    Write-Host "`n--- Changed-file summary ---" -ForegroundColor Yellow
    git diff --stat
    if ($LASTEXITCODE -ne 0) { throw 'Unable to read unstaged diff summary.' }
    git diff --cached --stat
    if ($LASTEXITCODE -ne 0) { throw 'Unable to read staged diff summary.' }

    Write-Host "`n--- Changed paths ---" -ForegroundColor Yellow
    git diff --name-status
    if ($LASTEXITCODE -ne 0) { throw 'Unable to read unstaged changed paths.' }
    git diff --cached --name-status
    if ($LASTEXITCODE -ne 0) { throw 'Unable to read staged changed paths.' }

    Write-Host "`n--- Untracked files ---" -ForegroundColor Yellow
    git ls-files --others --exclude-standard
    if ($LASTEXITCODE -ne 0) { throw 'Unable to list untracked files.' }

    Write-Host "`n--- Whitespace / conflict-marker integrity ---" -ForegroundColor Yellow
    git diff --check
    if ($LASTEXITCODE -ne 0) { throw 'Unstaged git diff --check failed.' }
    git diff --cached --check
    if ($LASTEXITCODE -ne 0) { throw 'Staged git diff --check failed.' }
    Write-Host '[PASS] Both diff integrity checks passed.' -ForegroundColor Green

    Write-Host "`n--- Secret-pattern screening (changed tracked files only) ---" -ForegroundColor Yellow
    $changed = @(& git diff --name-only; & git diff --cached --name-only) | Where-Object { $_ } | Sort-Object -Unique
    $suspicious = @()
    foreach ($relative in $changed) {
        $full = Join-Path $root $relative
        if (Test-Path -LiteralPath $full -PathType Leaf) {
            $hits = Select-String -LiteralPath $full -Pattern '(?i)(api[_-]?key\s*[:=]\s*["''][^"'']{12,}|secret\s*[:=]\s*["''][^"'']{12,}|password\s*[:=]\s*["''][^"'']{6,}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----)' -ErrorAction SilentlyContinue
            if ($hits) { $suspicious += "$relative : $($hits.Count) possible match(es)" }
        }
    }
    if ($suspicious.Count -gt 0) {
        Write-Host '[REVIEW REQUIRED] Possible secret-like patterns found; inspect manually.' -ForegroundColor Red
        $suspicious | ForEach-Object { Write-Host $_ }
    } else { Write-Host '[PASS] No obvious secret patterns found in changed tracked files.' -ForegroundColor Green }

    Write-Host "`n--- Commit readiness ---" -ForegroundColor Yellow
    Write-Host 'This audit does NOT stage, commit, reset, clean, checkout, or modify source files.'
    Write-Host 'Review the complete changed-file list and diff before creating a focused commit.'
    Write-Host "`nReport: $report" -ForegroundColor Cyan
}
catch {
    Write-Host "[FAIL] $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally {
    Stop-Transcript | Out-Null
}

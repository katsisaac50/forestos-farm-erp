$ErrorActionPreference = "Stop"

# Stage4YB1N-F1 — targeted actor email regex correction.
# Run from ForestOS repository root.

$Root = (Get-Location).Path
$Service = Join-Path $Root "apps\api\src\tasks\tasks.service.ts"
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$BackupDir = Join-Path $Root "backups\Stage4YB1N_F1_$Stamp"
$ReportDir = Join-Path $Root "reports"
New-Item -ItemType Directory -Force -Path $BackupDir, $ReportDir | Out-Null
$Report = Join-Path $ReportDir "ForestOS_Stage4YB1N_F1_$Stamp.txt"
Start-Transcript -Path $Report -Force | Out-Null

try {
    Write-Host "`n========== STAGE4YB1N-F1: PREFLIGHT ==========" -ForegroundColor Cyan

    if (!(Test-Path -LiteralPath $Service)) { throw "TasksService source file not found." }

    $source = Get-Content -LiteralPath $Service -Raw
    $bad = '/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/'
    $good = '/^[^\s@]+@[^\s@]+\.[^\s@]+$/'

    $badCount = ([regex]::Matches($source, [regex]::Escape($bad))).Count
    $goodCount = ([regex]::Matches($source, [regex]::Escape($good))).Count

    if ($badCount -ne 1) {
        if ($goodCount -eq 1) {
            Write-Host "Correct regex already present; no source change needed." -ForegroundColor Green
        } else {
            throw "Expected exactly one known double-escaped regex; found $badCount. No edit made."
        }
    }
    else {
        $relative = $Service.Substring($Root.Length).TrimStart('\')
        $backup = Join-Path $BackupDir $relative
        New-Item -ItemType Directory -Force -Path (Split-Path $backup -Parent) | Out-Null
        Copy-Item -LiteralPath $Service -Destination $backup -Force

        $updated = $source.Replace($bad, $good)
        if ($updated -eq $source) { throw "Targeted replacement produced no change." }

        $utf8 = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($Service, $updated, $utf8)

        $verify = Get-Content -LiteralPath $Service -Raw
        if (([regex]::Matches($verify, [regex]::Escape($good))).Count -ne 1) {
            throw "Post-edit verification failed. Preserve backup and inspect source."
        }
        if ($verify.Contains($bad)) { throw "Old faulty regex remains in source." }
        Write-Host "[PASS] Corrected only the actor email validation regex." -ForegroundColor Green
        Write-Host "Backup: $backup"
    }

    Push-Location $Root
    try {
        Write-Host "`n========== FOCUSED TASK SERVICE TESTS ==========" -ForegroundColor Cyan
        npm --prefix apps/api test -- --runInBand src/tasks/tasks.service.spec.ts
        if ($LASTEXITCODE -ne 0) { throw "Focused task service tests failed. Stop and inspect output." }

        Write-Host "`n========== FULL API TEST SUITE ==========" -ForegroundColor Cyan
        npm --prefix apps/api test -- --runInBand
        if ($LASTEXITCODE -ne 0) { throw "Full API test suite failed. Do not run build." }

        Write-Host "`n========== API BUILD ==========" -ForegroundColor Cyan
        npm --prefix apps/api run build
        if ($LASTEXITCODE -ne 0) { throw "API build failed. Preserve current state and inspect compiler output." }

        Write-Host "`n========== GIT DIFF CHECK ==========" -ForegroundColor Cyan
        git diff --check
        if ($LASTEXITCODE -ne 0) { throw "git diff --check failed." }
    }
    finally { Pop-Location }

    Write-Host "`nSTAGE4YB1N-F1 PASSED: focused tests, full API tests, API build, and diff check." -ForegroundColor Green
    Write-Host "Report: $Report"
}
catch {
    Write-Host "`nSTAGE4YB1N-F1 STOPPED: $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally {
    Stop-Transcript | Out-Null
}

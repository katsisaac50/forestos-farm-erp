[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$Stage = "Stage4BE-11F5-H4-R1"
$RepoRoot = (Get-Location).Path
$Timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$TargetDir = Join-Path $RepoRoot "scripts"
$Targets = @(
    (Join-Path $TargetDir "phase133-field-inspections-corrective-actions-tenant-audit.js"),
    (Join-Path $TargetDir "phase133-field-inspections-corrective-actions-tenant-audit-contract-tests.js")
)
$BackupRoot = Join-Path $RepoRoot "backups\$($Stage)_$Timestamp"
$ReportRoot = Join-Path $RepoRoot "reports"
$ReportPath = Join-Path $ReportRoot "$($Stage)_$Timestamp.txt"
$TranscriptStarted = $false

try {
    if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot "apps\api\package.json"))) {
        throw "Run this script from the ForestOS repository root."
    }
    foreach ($target in $Targets) {
        if (-not (Test-Path -LiteralPath $target)) { throw "Required generated file not found: $target" }
    }
    New-Item -ItemType Directory -Force -Path $BackupRoot, $ReportRoot | Out-Null
    Start-Transcript -LiteralPath $ReportPath -Force | Out-Null
    $TranscriptStarted = $true

    Write-Host "`n========== $Stage : UTF-8 BOM REPAIR ==========" -ForegroundColor Cyan
    Write-Host "[DIAGNOSIS] Windows PowerShell 5.1 Set-Content -Encoding UTF8 writes a UTF-8 BOM."
    Write-Host "[IMPACT] Node.js treats the BOM before the shebang as an invalid token."
    Write-Host "[SCOPE] Only the two generated Phase 133 JavaScript files will be normalized."

    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    foreach ($target in $Targets) {
        $name = Split-Path $target -Leaf
        $backup = Join-Path $BackupRoot $name
        Copy-Item -LiteralPath $target -Destination $backup
        $beforeHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash

        $content = [System.IO.File]::ReadAllText($target)
        $content = $content.TrimStart([char]0xFEFF)
        [System.IO.File]::WriteAllText($target, $content, $utf8NoBom)

        $afterHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
        $backupHash = (Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash
        if ($backupHash -ne $beforeHash) { throw "Backup verification failed for $name" }

        $bytes = [System.IO.File]::ReadAllBytes($target)
        $hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
        if ($hasBom) { throw "UTF-8 BOM remains in $name" }
        Write-Host "[NORMALIZED] $name"
        Write-Host "  Before SHA256: $beforeHash"
        Write-Host "  After  SHA256: $afterHash"
    }

    Write-Host "`n--- Node syntax checks ---" -ForegroundColor Yellow
    & node --check $Targets[0]
    if ($LASTEXITCODE -ne 0) { throw "Audit script syntax check failed." }
    & node --check $Targets[1]
    if ($LASTEXITCODE -ne 0) { throw "Contract test syntax check failed." }

    Write-Host "`n--- Phase 133 contract tests ---" -ForegroundColor Yellow
    & node $Targets[1]
    if ($LASTEXITCODE -ne 0) { throw "Phase 133 contract tests failed with exit code $LASTEXITCODE" }

    Write-Host "`n--- Targeted Git status ---" -ForegroundColor Yellow
    & git status --short -- $Targets[0] $Targets[1]

    Write-Host "`n========== $Stage COMPLETE ==========" -ForegroundColor Green
    Write-Host "UTF-8 BOM: REMOVED"
    Write-Host "Node syntax checks: PASSED"
    Write-Host "Phase 133 contract tests: PASSED"
    Write-Host "No database access or migration writes were performed."
    Write-Host "Backup directory: $BackupRoot"
    Write-Host "Report path: $ReportPath"
}
catch {
    Write-Host "`n[$Stage STOPPED] $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally {
    if ($TranscriptStarted) { Stop-Transcript | Out-Null }
}

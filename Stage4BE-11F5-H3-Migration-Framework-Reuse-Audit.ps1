$ErrorActionPreference = "Stop"
$Stage = "Stage4BE-11F5-H3"
$Root = (Get-Location).Path
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$ReportDir = Join-Path $Root "reports"
$Report = Join-Path $ReportDir "ForestOS_${Stage}_$Stamp.txt"
$TranscriptStarted = $false

function Show-Source([string]$RelativePath, [int]$MaxLines = 260) {
    $full = Join-Path $Root $RelativePath
    Write-Host "`n========== SOURCE: $RelativePath ==========" -ForegroundColor Yellow
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
        Write-Host "[MISSING]"
        return
    }
    $lines = Get-Content -LiteralPath $full
    $limit = [Math]::Min($lines.Count, $MaxLines)
    Write-Host "Total lines: $($lines.Count); displaying: $limit"
    for ($i = 0; $i -lt $limit; $i++) {
        Write-Host ("{0,5}: {1}" -f ($i + 1), $lines[$i])
    }
    if ($lines.Count -gt $limit) { Write-Host "[TRUNCATED AFTER $limit LINES]" }
}

try {
    if (-not (Test-Path (Join-Path $Root "apps\api\src\field-inspections\field-inspection.schema.ts"))) {
        throw "Run this script from the ForestOS repository root."
    }
    New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null
    Start-Transcript -Path $Report -Force | Out-Null
    $TranscriptStarted = $true

    Write-Host "`n========== $Stage : MIGRATION FRAMEWORK REUSE AUDIT ==========" -ForegroundColor Cyan
    Write-Host "Repository: $Root"
    Write-Host "[READ ONLY] No database access, source writes, migration execution, staging, or commits."
    Write-Host "[PRIVACY] No environment file contents or credentials are read."

    $targets = @(
        @{ Path = "scripts\phase123-legacy-tenant-data-migration-audit.js"; Max = 220 },
        @{ Path = "scripts\phase123-legacy-tenant-data-migration-contract-tests.js"; Max = 220 },
        @{ Path = "scripts\phase124-approved-tenant-migration-dry-run.js"; Max = 260 },
        @{ Path = "scripts\phase124-approved-tenant-migration-contract-tests.js"; Max = 260 },
        @{ Path = "scripts\phase128-inventory-migration-preflight.js"; Max = 220 },
        @{ Path = "scripts\phase129-inventory-migration-rehearsal.js"; Max = 220 },
        @{ Path = "scripts\phase130-inventory-migration-execution-guard.js"; Max = 220 },
        @{ Path = "scripts\phase131-inventory-migration-reconciliation.js"; Max = 220 },
        @{ Path = "scripts\phase132-inventory-migration-release-decision.js"; Max = 220 },
        @{ Path = "scripts\phase177-audit-tenant-migration-plan.js"; Max = 220 },
        @{ Path = "scripts\phase180-audit-writer-migration-readiness.js"; Max = 220 }
    )
    foreach ($target in $targets) { Show-Source $target.Path $target.Max }

    Write-Host "`n========== COMMON TRANSACTION IMPLEMENTATION DISCOVERY ==========" -ForegroundColor Cyan
    $common = Join-Path $Root "apps\api\src\common"
    if (Test-Path -LiteralPath $common -PathType Container) {
        Get-ChildItem -LiteralPath $common -Recurse -File |
            Where-Object { $_.Name -match "(?i)unit.?of.?work|transaction" } |
            ForEach-Object {
                $rel = $_.FullName.Substring($Root.Length).TrimStart('\')
                Show-Source $rel 180
            }
    } else {
        Write-Host "[MISSING] apps\api\src\common"
    }

    Write-Host "`n========== TARGET COLLECTION REFERENCES ==========" -ForegroundColor Cyan
    $targetDirs = @(
        (Join-Path $Root "apps\api\src\field-inspections"),
        (Join-Path $Root "apps\api\src\corrective-actions")
    )
    foreach ($dir in $targetDirs) {
        if (Test-Path -LiteralPath $dir) {
            Get-ChildItem -LiteralPath $dir -File |
                Where-Object { $_.Extension -in @(".ts", ".js") } |
                ForEach-Object {
                    Write-Host "`n--- $($_.Name) ---" -ForegroundColor Yellow
                    Select-String -LiteralPath $_.FullName -Pattern "collection:|organizationId|sourceInspectionId|createdBy|assignedTo|findOne|find\(" |
                        ForEach-Object { Write-Host ("{0}: {1}" -f $_.LineNumber, $_.Line.Trim()) }
                }
        }
    }

    Write-Host "`n========== GIT SAFETY ==========" -ForegroundColor Cyan
    git status --short -- "scripts/phase123-legacy-tenant-data-migration-audit.js" "scripts/phase124-approved-tenant-migration-dry-run.js" "scripts/phase128-inventory-migration-preflight.js" "scripts/phase129-inventory-migration-rehearsal.js" "scripts/phase130-inventory-migration-execution-guard.js" "scripts/phase131-inventory-migration-reconciliation.js" "scripts/phase132-inventory-migration-release-decision.js" "scripts/phase177-audit-tenant-migration-plan.js" "scripts/phase180-audit-writer-migration-readiness.js"
    if ($LASTEXITCODE -ne 0) { throw "Git status inspection failed." }
    Write-Host "[PASS] No source files written, staged, or committed."
    Write-Host "Report path: $Report"
}
catch {
    Write-Host "`n[$Stage STOPPED] $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally {
    if ($TranscriptStarted) { Stop-Transcript | Out-Null }
}

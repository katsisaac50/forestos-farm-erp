# Stage4BE-11F4 - Final Backend Implementation Preflight
# Read-only inspection. No source edits, database calls, staging, or commits.
$ErrorActionPreference = "Stop"
$RepoRoot = (Get-Location).Path
$ApiRoot = Join-Path $RepoRoot "apps\api"
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$ReportDir = Join-Path $RepoRoot "reports"
New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null
$Report = Join-Path $ReportDir "ForestOS_Stage4BE-11F4_Backend_Implementation_Preflight_$Stamp.txt"
Start-Transcript -Path $Report -Force | Out-Null

function Write-Section([string]$Title) {
    Write-Host "`n========== $Title ==========" -ForegroundColor Cyan
}
function Show-File([string]$RelativePath) {
    $Path = Join-Path $RepoRoot $RelativePath
    Write-Host "`n--- FILE: $RelativePath ---" -ForegroundColor Yellow
    if (-not (Test-Path -LiteralPath $Path)) {
        Write-Host "[MISSING]"
        return
    }
    $Lines = Get-Content -LiteralPath $Path
    for ($i = 0; $i -lt $Lines.Count; $i++) {
        "{0,5}: {1}" -f ($i + 1), $Lines[$i] | Write-Host
    }
}
try {
    Write-Section "STAGE 4BE-11F4: FINAL BACKEND IMPLEMENTATION PREFLIGHT"
    Write-Host "Repository: $RepoRoot"
    Write-Host "API root: $ApiRoot"
    if (-not (Test-Path (Join-Path $ApiRoot "package.json"))) { throw "Run from ForestOS repository root; apps/api/package.json not found." }

    Write-Section "1. READ-ONLY GIT BASELINE"
    git status --short
    Write-Host "`nStaged paths:"
    git diff --cached --name-only
    Write-Host "`nHEAD:"
    git log -1 --oneline

    Write-Section "2. COMPLETE TARGET MODULE SOURCE"
    $TargetFiles = @(
        "apps\api\src\field-inspections\dto.ts",
        "apps\api\src\field-inspections\field-inspection.schema.ts",
        "apps\api\src\field-inspections\field-inspections.controller.ts",
        "apps\api\src\field-inspections\field-inspections.module.ts",
        "apps\api\src\field-inspections\field-inspections.service.ts",
        "apps\api\src\corrective-actions\dto.ts",
        "apps\api\src\corrective-actions\corrective-action.schema.ts",
        "apps\api\src\corrective-actions\corrective-actions.controller.ts",
        "apps\api\src\corrective-actions\corrective-actions.module.ts",
        "apps\api\src\corrective-actions\corrective-actions.service.ts"
    )
    foreach ($File in $TargetFiles) { Show-File $File }

    Write-Section "3. ALL MONGOOSE QUERY AND WRITE SITES IN TARGET SERVICES"
    $ServiceFiles = @(
        (Join-Path $ApiRoot "src\field-inspections\field-inspections.service.ts"),
        (Join-Path $ApiRoot "src\corrective-actions\corrective-actions.service.ts")
    )
    $QueryPattern = '\.(find|findById|findOne|findOneAndUpdate|findByIdAndUpdate|updateOne|updateMany|deleteOne|deleteMany|countDocuments|estimatedDocumentCount|aggregate|create|insertMany|bulkWrite|save|populate)\s*\('
    foreach ($File in $ServiceFiles) {
        Write-Host "`n--- $($File.Substring($RepoRoot.Length + 1)) ---" -ForegroundColor Yellow
        Select-String -Path $File -Pattern $QueryPattern -AllMatches |
            ForEach-Object { "{0}: {1}" -f $_.LineNumber, $_.Line.Trim() }
    }

    Write-Section "4. ESTABLISHED TENANT AND TRANSACTION PATTERNS"
    $PatternFiles = @(
        "apps\api\src\organizations\organization-access.service.ts",
        "apps\api\src\organizations\organization-context.ts",
        "apps\api\src\organizations\organizations.module.ts",
        "apps\api\src\common\organization-scope.ts",
        "apps\api\src\common\unit-of-work.ts",
        "apps\api\src\audit\audit.service.ts",
        "apps\api\src\audit\audit.module.ts",
        "apps\api\src\plantations\plantations.controller.ts",
        "apps\api\src\plantations\plantations.service.ts",
        "apps\api\src\harvest\harvest.controller.ts",
        "apps\api\src\harvest\harvest.service.ts"
    )
    foreach ($File in $PatternFiles) { Show-File $File }

    Write-Section "5. TEST FILES AND JEST CONFIGURATION"
    $TestFiles = Get-ChildItem -Path (Join-Path $ApiRoot "src") -Recurse -File |
        Where-Object { $_.Name -match '\.(spec|test)\.ts$' -or $_.Name -match 'jest.*\.(js|ts|json)$' }
    foreach ($File in $TestFiles) {
        Write-Host ($File.FullName.Substring($RepoRoot.Length + 1))
    }
    Write-Host "`n--- API package scripts and Jest settings ---"
    $Package = Get-Content (Join-Path $ApiRoot "package.json") -Raw | ConvertFrom-Json
    $Package.scripts | Format-List | Out-String | Write-Host
    $JestFiles = Get-ChildItem -Path $ApiRoot -Recurse -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match 'jest.*\.(js|ts|json)$' -and $_.FullName -notmatch '\\node_modules\\|\\dist\\' }
    foreach ($File in $JestFiles) { Show-File ($File.FullName.Substring($RepoRoot.Length + 1)) }

    Write-Section "6. RELATED CROSS-MODULE CONSUMERS"
    $ConsumerRoots = @(
        (Join-Path $RepoRoot "apps\web\src\app"),
        (Join-Path $RepoRoot "apps\web\src\components")
    )
    foreach ($Root in $ConsumerRoots) {
        if (Test-Path $Root) {
            Get-ChildItem -Path $Root -Recurse -File -Include *.ts,*.tsx |
                Select-String -Pattern 'field-inspections|corrective-actions|operations-intelligence|worker-accountability' |
                ForEach-Object { "{0}:{1}: {2}" -f $_.Path.Substring($RepoRoot.Length + 1), $_.LineNumber, $_.Line.Trim() }
        }
    }

    Write-Section "7. PRE-FLIGHT SAFETY SUMMARY"
    Write-Host "[READ ONLY] No source files were changed."
    Write-Host "[READ ONLY] No database connection or query was made."
    Write-Host "[READ ONLY] No Git staging, commit, reset, checkout, or cleanup was performed."
    Write-Host "Report: $Report"
}
catch {
    Write-Host "`n[PREFLIGHT ERROR] $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally {
    Stop-Transcript | Out-Null
}

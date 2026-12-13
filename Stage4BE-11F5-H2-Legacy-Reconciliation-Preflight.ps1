$ErrorActionPreference = "Stop"
$Stage = "Stage4BE-11F5-H2"
$Root = (Get-Location).Path
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$ReportDir = Join-Path $Root "reports"
$Report = Join-Path $ReportDir "ForestOS_${Stage}_$Stamp.txt"
$TranscriptStarted = $false

function Write-Section([string]$Name) {
    Write-Host "`n========== $Name ==========" -ForegroundColor Cyan
}
function Write-FileEvidence([string]$Path, [string[]]$Patterns, [int]$Context = 2) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        Write-Host "[MISSING] $Path" -ForegroundColor DarkYellow
        return
    }
    Write-Host "`n--- $Path ---" -ForegroundColor Yellow
    $lines = Get-Content -LiteralPath $Path
    $hits = New-Object System.Collections.Generic.List[int]
    for ($i = 0; $i -lt $lines.Count; $i++) {
        foreach ($pattern in $Patterns) {
            if ($lines[$i] -match $pattern) {
                $hits.Add($i)
                break
            }
        }
    }
    if ($hits.Count -eq 0) {
        Write-Host "[NO MATCH]"
        return
    }
    $shown = New-Object 'System.Collections.Generic.HashSet[int]'
    foreach ($hit in $hits) {
        $start = [Math]::Max(0, $hit - $Context)
        $end = [Math]::Min($lines.Count - 1, $hit + $Context)
        for ($j = $start; $j -le $end; $j++) {
            if ($shown.Add($j)) {
                Write-Host ("{0,5}: {1}" -f ($j + 1), $lines[$j])
            }
        }
        Write-Host "-----"
    }
}

try {
    if (-not (Test-Path (Join-Path $Root "apps\api\src\field-inspections\field-inspection.schema.ts")) -or
        -not (Test-Path (Join-Path $Root "apps\api\src\corrective-actions\corrective-action.schema.ts"))) {
        throw "Run this script from the ForestOS repository root."
    }
    New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null
    Start-Transcript -Path $Report -Force | Out-Null
    $TranscriptStarted = $true

    Write-Section "$Stage : LEGACY TENANT DATA RECONCILIATION PREFLIGHT"
    Write-Host "Repository: $Root"
    Write-Host "[READ ONLY] No database connection, writes, migrations, backfills, staging, or commits."
    Write-Host "[PRIVACY] Environment values and credential files are not read or printed."

    Write-Section "1. TARGET SCHEMA AND TENANT SCOPE"
    Write-FileEvidence (Join-Path $Root "apps\api\src\field-inspections\field-inspection.schema.ts") @("organizationId", "Schema", "index") 3
    Write-FileEvidence (Join-Path $Root "apps\api\src\corrective-actions\corrective-action.schema.ts") @("organizationId", "sourceInspectionId", "Schema", "index") 3
    Write-FileEvidence (Join-Path $Root "apps\api\src\organizations\organization-scope.ts") @("organizationFilter", "organizationDocument") 5
    Write-FileEvidence (Join-Path $Root "apps\api\src\organizations\organization-context.ts") @("OrganizationContext", "requireOrganizationContext", "hasOrganizationRole") 4

    Write-Section "2. EXISTING MIGRATION / BACKFILL CONVENTIONS"
    $searchRoots = @(
        (Join-Path $Root "apps\api\src"),
        (Join-Path $Root "apps\api\scripts"),
        (Join-Path $Root "scripts"),
        (Join-Path $Root "migrations"),
        (Join-Path $Root "apps\api\migrations")
    )
    $files = @()
    foreach ($dir in $searchRoots) {
        if (Test-Path -LiteralPath $dir -PathType Container) {
            $files += Get-ChildItem -LiteralPath $dir -Recurse -File -ErrorAction SilentlyContinue |
                Where-Object { $_.Extension -in @(".ts", ".js", ".json", ".ps1", ".sql") }
        }
    }
    $files = $files | Sort-Object FullName -Unique
    Write-Host "Source/script files inspected: $($files.Count)"
    $migrationCandidates = @($files | Where-Object {
        $_.FullName -match "(?i)migrat|backfill|repair|reconcile|bootstrap|seed"
    })
    Write-Host "Migration/backfill/repair candidate files: $($migrationCandidates.Count)"
    foreach ($file in ($migrationCandidates | Select-Object -First 80)) {
        $relative = $file.FullName.Substring($Root.Length).TrimStart('\')
        Write-Host "CANDIDATE: $relative"
    }
    if ($migrationCandidates.Count -gt 80) {
        Write-Host "[TRUNCATED] Candidate listing capped at 80 files."
    }

    Write-Section "3. MIGRATION PATTERN EXAMPLES"
    $patternFiles = @($files | Where-Object {
        $_.FullName -match "(?i)migrat|backfill|repair|reconcile"
    } | Select-Object -First 12)
    foreach ($file in $patternFiles) {
        $relative = $file.FullName.Substring($Root.Length).TrimStart('\')
        Write-FileEvidence $file.FullName @("dry.?run", "writeConcern", "bulkWrite", "updateMany", "findOneAndUpdate", "withTransaction", "backup", "confirm", "organizationId") 2
    }
    if ($patternFiles.Count -eq 0) {
        Write-Host "[NO EXISTING MIGRATION EXAMPLES FOUND IN SEARCHED ROOTS]"
    }

    Write-Section "4. DATABASE MODEL / CONNECTION CONVENTIONS"
    $modelFiles = @(
        "apps\api\src\app.module.ts",
        "apps\api\src\common\unit-of-work.service.ts",
        "apps\api\src\organizations\organization-access.service.ts",
        "apps\api\src\field-inspections\field-inspections.service.ts",
        "apps\api\src\corrective-actions\corrective-actions.service.ts"
    )
    foreach ($relative in $modelFiles) {
        Write-FileEvidence (Join-Path $Root $relative) @("MongooseModule", "forRoot", "connectionName", "UnitOfWork", "withTransaction", "organizationFilter", "organizationId", "Model<") 3
    }

    Write-Section "5. CONFIGURATION FILE INVENTORY (NAMES ONLY)"
    $configNames = @(
        ".env", ".env.local", ".env.production", "apps\api\.env", "apps\api\.env.local",
        "apps\api\.env.production", "apps\api\package.json", "package.json"
    )
    foreach ($relative in $configNames) {
        $path = Join-Path $Root $relative
        if (Test-Path -LiteralPath $path -PathType Leaf) {
            $item = Get-Item -LiteralPath $path
            Write-Host ("PRESENT: {0} ({1} bytes)" -f $relative, $item.Length)
        } else {
            Write-Host "ABSENT: $relative"
        }
    }
    Write-Host "[SKIPPED] No environment file contents or connection strings were opened."

    Write-Section "6. SAFETY DECISIONS"
    Write-Host "[RULE] Do not infer organization ownership from creator email, assignedTo, or global role."
    Write-Host "[RULE] Do not backfill records unless a responsible organization owner approves an explicit mapping."
    Write-Host "[RULE] Future dry-run must report counts by collection and organizationId presence before proposing any update."
    Write-Host "[RULE] Dry-run output must identify ambiguous/unmapped records and must not mutate the database."
    Write-Host "[RULE] Any eventual migration requires a separate reviewed script, backup/restore plan, idempotency, transaction/batch strategy, and post-migration verification."
    Write-Host "[LIMIT] This source audit does not establish actual database counts or prove a database is reachable."

    Write-Section "7. GIT SAFETY"
    git status --short -- "apps/api/src/field-inspections" "apps/api/src/corrective-actions" "apps/web/src/app/(app)/field-inspections/page.tsx" "apps/web/src/app/(app)/corrective-actions/page.tsx"
    if ($LASTEXITCODE -ne 0) { throw "Git status inspection failed." }
    Write-Host "[PASS] Read-only stage; no source files written, staged, or committed."
    Write-Host "Report path: $Report"
}
catch {
    Write-Host "`n[$Stage STOPPED] $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally {
    if ($TranscriptStarted) { Stop-Transcript | Out-Null }
}

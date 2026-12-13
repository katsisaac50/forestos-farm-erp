$ErrorActionPreference = "Stop"
$Stage = "Stage4BE-11F5-H1-R3"
$Root = (Get-Location).Path
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$Backup = Join-Path $Root "backups\${Stage}_$Stamp"
$ReportDir = Join-Path $Root "reports"
$Report = Join-Path $ReportDir "ForestOS_${Stage}_$Stamp.txt"
$TranscriptStarted = $false

function Assert-Contains([string]$Text, [string]$Needle, [string]$Label) {
    if (-not $Text.Contains($Needle)) { throw "Expected source anchor not found: $Label" }
}
function Replace-AllExpected([string]$Text, [string]$Old, [string]$New, [string]$Label) {
    $count = ([regex]::Matches($Text, [regex]::Escape($Old))).Count
    if ($count -lt 1) {
        if ($Text.Contains($New)) {
            Write-Host "[PASS] $Label already uses the approved wording." -ForegroundColor Green
            return $Text
        }
        throw "Neither the old nor approved wording was found for '$Label'. No write performed for this file."
    }
    Write-Host "[INFO] $Label : replacing $count occurrence(s)." -ForegroundColor Yellow
    return $Text.Replace($Old, $New)
}

try {
    if (-not (Test-Path (Join-Path $Root "apps\api\src\auth\auth.controller.ts"))) {
        throw "Run this script from the ForestOS repository root."
    }
    New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null
    Start-Transcript -Path $Report -Force | Out-Null
    $TranscriptStarted = $true

    Write-Host "`n========== $Stage : EMAIL-ONLY ASSIGNMENT CONTRACT ==========" -ForegroundColor Cyan
    Write-Host "Repository: $Root"
    Write-Host "This stage changes frontend wording only. It does not change assignment data, authorization, or database records."

    $files = @(
        @{
            Path = "apps\web\src\app\(app)\field-inspections\page.tsx"
            Old = "Use the worker's login email/username"
            New = "Use the worker's account email"
            Label = "field inspection assignment placeholder"
        },
        @{
            Path = "apps\web\src\app\(app)\corrective-actions\page.tsx"
            Old = "Email/username used to sign in"
            New = "Worker's account email"
            Label = "corrective action assignment placeholder"
        }
    )

    # Validate all anchors before making any source change.
    $prepared = @()
    foreach ($item in $files) {
        $full = Join-Path $Root $item.Path
        if (-not (Test-Path $full)) { throw "Required file missing: $($item.Path)" }
        $source = [System.IO.File]::ReadAllText($full)
        # Idempotent preflight: accept either the old placeholder or the approved wording.
        # Replace-AllExpected fails closed if neither is present.
        $updated = Replace-AllExpected $source $item.Old $item.New $item.Label
        $prepared += [pscustomobject]@{ FullPath = $full; RelativePath = $item.Path; Original = $source; Updated = $updated; ApprovedText = $item.New }
    }

    # Timestamped backups preserve the exact pre-change versions.
    New-Item -ItemType Directory -Force -Path $Backup | Out-Null
    foreach ($item in $prepared) {
        $backupPath = Join-Path $Backup $item.RelativePath
        New-Item -ItemType Directory -Force -Path (Split-Path $backupPath -Parent) | Out-Null
        [System.IO.File]::WriteAllText($backupPath, $item.Original, (New-Object System.Text.UTF8Encoding($false)))
        if ((Get-FileHash $backupPath -Algorithm SHA256).Hash -ne (Get-FileHash $item.FullPath -Algorithm SHA256).Hash) {
            throw "Backup verification failed for $($item.RelativePath)"
        }
    }
    Write-Host "[PASS] Timestamped backups verified: $Backup" -ForegroundColor Green

    foreach ($item in $prepared) {
        [System.IO.File]::WriteAllText($item.FullPath, $item.Updated, (New-Object System.Text.UTF8Encoding($false)))
        Write-Host "[UPDATED] $($item.RelativePath)" -ForegroundColor Green
    }

    Write-Host "`n========== AUTHENTICATION CONTRACT ASSERTIONS ==========" -ForegroundColor Cyan
    $auth = [System.IO.File]::ReadAllText((Join-Path $Root "apps\api\src\auth\auth.controller.ts"))
    Assert-Contains $auth "String(body.email||'').trim().toLowerCase()" "email-based login"
    Assert-Contains $auth "email:user.email" "JWT email claim"
    Write-Host "[PASS] Current login contract authenticates by email and issues an email claim."

    $field = [System.IO.File]::ReadAllText((Join-Path $Root "apps\api\src\field-inspections\field-inspections.service.ts"))
    $actions = [System.IO.File]::ReadAllText((Join-Path $Root "apps\api\src\corrective-actions\corrective-actions.service.ts"))
    Assert-Contains $field "record.assignedTo.toLowerCase() !== actorEmail.toLowerCase()" "field inspection email assignment comparison"
    Assert-Contains $actions "row.assignedTo.toLowerCase() !== actorEmail.toLowerCase()" "corrective action email assignment comparison"
    Write-Host "[PASS] Worker assignment checks remain tied to the authenticated account email."
    Write-Host "[PASS] No username fallback or weakened identity matching was introduced."

    Write-Host "`n========== FRONTEND CONTRACT ASSERTIONS ==========" -ForegroundColor Cyan
    foreach ($item in $prepared) {
        $source = [System.IO.File]::ReadAllText($item.FullPath)
        if (-not $source.Contains($item.ApprovedText)) {
            throw "Approved frontend wording not found in $($item.RelativePath)"
        }
        if ($source.Contains("email/username") -or $source.Contains("Email/username") -or $source.Contains("login email/username")) {
            throw "Ambiguous email/username wording remains in $($item.RelativePath)"
        }
        Write-Host "[PASS] $($item.RelativePath)"
    }

    Write-Host "`n========== LEGACY DATA POLICY ==========" -ForegroundColor Cyan
    Write-Host "[POLICY] Existing records without organizationId remain unchanged and invisible to tenant-scoped reads."
    Write-Host "[POLICY] Do not infer ownership from creator email, assignedTo, or global account role."
    Write-Host "[POLICY] Reconciliation requires a separately reviewed, organization-approved mapping and dry-run report."
    Write-Host "[POLICY] No migration, backfill, reassignment, deletion, or database operation is performed in this stage."

    Write-Host "`n========== VALIDATION ==========" -ForegroundColor Cyan
    Push-Location (Join-Path $Root "apps\web")
    try {
        npm run build
        if ($LASTEXITCODE -ne 0) { throw "Web production build failed." }
    } finally { Pop-Location }
    Write-Host "[PASS] Web production build." -ForegroundColor Green

    Push-Location (Join-Path $Root "apps\api")
    try {
        npm test -- --runInBand
        if ($LASTEXITCODE -ne 0) { throw "API regression suite failed." }
    } finally { Pop-Location }
    Write-Host "[PASS] Full API regression suite." -ForegroundColor Green

    Write-Host "`n========== GIT SAFETY ==========" -ForegroundColor Cyan
    git diff --check
    if ($LASTEXITCODE -ne 0) { throw "git diff --check failed." }
    Write-Host "`n--- Targeted status ---"
    git status --short -- "apps/web/src/app/(app)/field-inspections/page.tsx" "apps/web/src/app/(app)/corrective-actions/page.tsx"
    Write-Host "`n[PASS] No files staged or committed. No unrelated paths modified by this script." -ForegroundColor Green
    Write-Host "Backup directory: $Backup"
    Write-Host "Report path: $Report"
}
catch {
    Write-Host "`n[$Stage STOPPED] $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally {
    if ($TranscriptStarted) { Stop-Transcript | Out-Null }
}

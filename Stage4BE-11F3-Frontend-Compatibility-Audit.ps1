[CmdletBinding()]
param(
    [string]$RepositoryRoot = (Get-Location).Path
)

$ErrorActionPreference = 'Stop'
$Stage = 'Stage4BE-11F3'
$Stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$ReportDir = Join-Path $RepositoryRoot 'reports'
$ReportPath = Join-Path $ReportDir "ForestOS_${Stage}_Frontend_Compatibility_Audit_${Stamp}.txt"
New-Item -ItemType Directory -Path $ReportDir -Force | Out-Null
Start-Transcript -Path $ReportPath -Force | Out-Null

try {
    Write-Host "`n========== $Stage : FRONTEND COMPATIBILITY AUDIT ==========" -ForegroundColor Cyan
    Write-Host "Repository: $RepositoryRoot"

    if (-not (Test-Path (Join-Path $RepositoryRoot 'apps\web\src'))) {
        throw "apps\web\src was not found. Run this script from the ForestOS repository root or pass -RepositoryRoot."
    }

    $WebRoot = Join-Path $RepositoryRoot 'apps\web\src'
    $ApiClientCandidates = @(
        (Join-Path $RepositoryRoot 'apps\web\src\lib\api.ts'),
        (Join-Path $RepositoryRoot 'apps\web\src\lib\api-client.ts')
    )

    Write-Host "`n--- 1. Git baseline (read-only) ---" -ForegroundColor Yellow
    Push-Location $RepositoryRoot
    try {
        git status --short
        Write-Host "`nHEAD:"
        git log -1 --oneline
        Write-Host "`nStaged paths:"
        git diff --cached --name-only
    } finally { Pop-Location }

    $Files = @(Get-ChildItem -Path $WebRoot -Recurse -File -Include *.ts,*.tsx,*.js,*.jsx |
        Where-Object { $_.FullName -notmatch '\\(node_modules|\.next|dist|build)\\' })

    Write-Host "`n--- 2. Frontend API call sites ---" -ForegroundColor Yellow
    $ApiPatterns = @(
        'field-inspections',
        'corrective-actions',
        'from-inspection',
        'analytics'
    )
    foreach ($Pattern in $ApiPatterns) {
        Write-Host "`n### Pattern: $Pattern" -ForegroundColor Cyan
        $Hits = $Files | Select-String -SimpleMatch -Pattern $Pattern
        if ($Hits) {
            foreach ($Hit in $Hits) {
                $Relative = $Hit.Path.Substring($RepositoryRoot.Length).TrimStart('\','/')
                Write-Host ("{0}:{1}: {2}" -f $Relative, $Hit.LineNumber, $Hit.Line.Trim())
            }
        } else { Write-Host '[NO MATCH]' }
    }

    Write-Host "`n--- 3. Shared API client organization-header behaviour ---" -ForegroundColor Yellow
    foreach ($Candidate in $ApiClientCandidates) {
        if (Test-Path $Candidate) {
            Write-Host "`nFILE: $($Candidate.Substring($RepositoryRoot.Length).TrimStart('\','/'))"
            Select-String -Path $Candidate -Pattern 'X-Organization-Id|x-organization-id|organizationId|activeOrganization|interceptors|headers|fetch\(|axios' -Context 3,5 |
                ForEach-Object { $_.ToString() }
        }
    }

    Write-Host "`n--- 4. Session and active-organization state usage ---" -ForegroundColor Yellow
    $SessionHits = $Files | Select-String -Pattern 'activeOrganizationId|forestos_active_organization|forestos_organization_id|X-Organization-Id|x-organization-id' 
    if ($SessionHits) {
        foreach ($Hit in $SessionHits) {
            $Relative = $Hit.Path.Substring($RepositoryRoot.Length).TrimStart('\','/')
            Write-Host ("{0}:{1}: {2}" -f $Relative, $Hit.LineNumber, $Hit.Line.Trim())
        }
    } else { Write-Host '[NO MATCH]' }

    Write-Host "`n--- 5. Candidate inspection/action UI components and response contracts ---" -ForegroundColor Yellow
    $ContractPatterns = @(
        'FieldInspection',
        'CorrectiveAction',
        'inspectionType',
        'assignedTo',
        'completionRate',
        'byStatus',
        'byPriority',
        'closedOnTime',
        'evidenceReference',
        'reviewNote',
        'sourceInspectionId'
    )
    foreach ($Pattern in $ContractPatterns) {
        Write-Host "`n### Pattern: $Pattern" -ForegroundColor Cyan
        $Hits = $Files | Select-String -SimpleMatch -Pattern $Pattern
        if ($Hits) {
            foreach ($Hit in $Hits) {
                $Relative = $Hit.Path.Substring($RepositoryRoot.Length).TrimStart('\','/')
                Write-Host ("{0}:{1}: {2}" -f $Relative, $Hit.LineNumber, $Hit.Line.Trim())
            }
        } else { Write-Host '[NO MATCH]' }
    }

    Write-Host "`n--- 6. Existing frontend/API tests ---" -ForegroundColor Yellow
    $TestFiles = @(Get-ChildItem -Path (Join-Path $RepositoryRoot 'apps') -Recurse -File |
        Where-Object {
            $_.FullName -notmatch '\\(node_modules|\.next|dist|build)\\' -and
            $_.Name -match '\.(spec|test)\.(ts|tsx|js|jsx)$'
        })
    $TestHits = $TestFiles | Select-String -Pattern 'field-inspections|corrective-actions|FieldInspection|CorrectiveAction'
    if ($TestHits) {
        foreach ($Hit in $TestHits) {
            $Relative = $Hit.Path.Substring($RepositoryRoot.Length).TrimStart('\','/')
            Write-Host ("{0}:{1}: {2}" -f $Relative, $Hit.LineNumber, $Hit.Line.Trim())
        }
    } else { Write-Host '[NO MATCH]' }

    Write-Host "`n--- 7. Source inventory ---" -ForegroundColor Yellow
    Write-Host ("Frontend source files scanned: {0}" -f $Files.Count)
    Write-Host ("Test files scanned: {0}" -f $TestFiles.Count)
    foreach ($Path in @(
        'apps\web\src\lib\api.ts',
        'apps\web\src\lib\session-context.tsx',
        'apps\api\src\field-inspections\field-inspections.controller.ts',
        'apps\api\src\corrective-actions\corrective-actions.controller.ts'
    )) {
        $Full = Join-Path $RepositoryRoot $Path
        Write-Host ("{0}: {1}" -f $Path, (Test-Path $Full))
    }

    Write-Host "`n--- 8. Safety declaration ---" -ForegroundColor Green
    Write-Host '[PASS] Read-only source search and Git inspection only.'
    Write-Host '[PASS] No source files edited.'
    Write-Host '[PASS] No database connection or database operation attempted.'
    Write-Host '[PASS] No Git staging, commit, reset, clean, checkout, or deletion performed.'
    Write-Host "`nAudit complete. Review every API call site and the shared header behaviour before backend implementation."
    Write-Host "`nReport saved: $ReportPath" -ForegroundColor Green
}
catch {
    Write-Host "`n[FAIL] $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally {
    Stop-Transcript | Out-Null
}

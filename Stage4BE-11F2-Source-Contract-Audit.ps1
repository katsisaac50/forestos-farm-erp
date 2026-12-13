[CmdletBinding()]
param([string]$RepoRoot = (Get-Location).Path)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path $RepoRoot).Path
$ApiRoot = Join-Path $RepoRoot "apps\api"
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$ReportDir = Join-Path $RepoRoot "reports"
New-Item -ItemType Directory -Path $ReportDir -Force | Out-Null
$ReportPath = Join-Path $ReportDir "ForestOS_Stage4BE-11F2_Source_Contract_Audit_$Stamp.txt"

$Targets = @(
    "src\field-inspections\dto.ts",
    "src\field-inspections\field-inspection.schema.ts",
    "src\field-inspections\field-inspections.controller.ts",
    "src\field-inspections\field-inspections.module.ts",
    "src\field-inspections\field-inspections.service.ts",
    "src\corrective-actions\dto.ts",
    "src\corrective-actions\corrective-action.schema.ts",
    "src\corrective-actions\corrective-actions.controller.ts",
    "src\corrective-actions\corrective-actions.module.ts",
    "src\corrective-actions\corrective-actions.service.ts",
    "src\organizations\organization-access.service.ts",
    "src\organizations\organization-context.ts",
    "src\organizations\organizations.module.ts",
    "src\app.module.ts",
    "src\common\unit-of-work.ts",
    "src\audit\audit.module.ts",
    "src\audit\audit.service.ts"
)

Start-Transcript -Path $ReportPath -Force | Out-Null
try {
    Write-Host "`n========== STAGE 4BE-11F2: SOURCE CONTRACT AUDIT ==========" -ForegroundColor Cyan
    Write-Host "Repository: $RepoRoot"
    Write-Host "API root: $ApiRoot"
    if (-not (Test-Path $ApiRoot)) { throw "apps\api not found." }

    Push-Location $RepoRoot
    try {
        Write-Host "`n--- 1. Git baseline (read-only) ---" -ForegroundColor Yellow
        git log -1 --oneline
        git status --short
        Write-Host "`nStaged paths:"
        git diff --cached --name-only

        Write-Host "`n--- 2. Complete target source files ---" -ForegroundColor Yellow
        foreach ($Relative in $Targets) {
            $Full = Join-Path $ApiRoot $Relative
            Write-Host "`n`n========== FILE: apps\api\$Relative =========="
            if (Test-Path $Full) {
                $Content = Get-Content -LiteralPath $Full
                for ($i = 0; $i -lt $Content.Count; $i++) {
                    "{0,5}: {1}" -f ($i + 1), $Content[$i] | Write-Host
                }
            } else {
                Write-Host "[FILE NOT FOUND]"
            }
        }

        Write-Host "`n--- 3. Existing organization-scoped service/controller patterns ---" -ForegroundColor Yellow
        $PatternRoots = @(
            "src\plantations",
            "src\harvest",
            "src\case-evidence",
            "src\tasks"
        )
        foreach ($RelativeRoot in $PatternRoots) {
            $FullRoot = Join-Path $ApiRoot $RelativeRoot
            if (-not (Test-Path $FullRoot)) { continue }
            Get-ChildItem -Path $FullRoot -Recurse -File -Filter "*.ts" |
                Where-Object { $_.Name -match "service|controller|module|schema" } |
                Sort-Object FullName |
                ForEach-Object {
                    Write-Host "`nFILE: $($_.FullName.Substring($RepoRoot.Length).TrimStart('\'))"
                    Select-String -LiteralPath $_.FullName -Pattern `
                        "resolveContext|organizationId|organizationFilter|organizationDocument|recordForTenant|UnitOfWork|@Req\(\)|X-Organization-Id" `
                        -CaseSensitive:$false |
                        Select-Object -First 35 |
                        ForEach-Object { "{0,5}: {1}" -f $_.LineNumber, $_.Line.Trim() } |
                        Write-Host
                }
        }

        Write-Host "`n--- 4. Existing tests for target modules ---" -ForegroundColor Yellow
        foreach ($RelativeRoot in @("src\field-inspections", "src\corrective-actions")) {
            $FullRoot = Join-Path $ApiRoot $RelativeRoot
            if (Test-Path $FullRoot) {
                Get-ChildItem -Path $FullRoot -Recurse -File |
                    Where-Object { $_.Name -match "\.spec\.ts$|\.test\.ts$" } |
                    ForEach-Object {
                        Write-Host "`nFILE: $($_.FullName.Substring($RepoRoot.Length).TrimStart('\'))"
                        Get-Content -LiteralPath $_.FullName |
                            ForEach-Object -Begin { $n = 0 } -Process { $n++; "{0,5}: {1}" -f $n, $_ | Write-Host }
                    }
            }
        }

        Write-Host "`n--- 5. Safety declaration ---" -ForegroundColor Yellow
        Write-Host "[PASS] Source inspection only."
        Write-Host "[PASS] No source files edited."
        Write-Host "[PASS] No database connection or database operation attempted."
        Write-Host "[PASS] No Git staging, commit, reset, clean, checkout, or deletion performed."
        Write-Host "`nAudit complete. This report is the implementation source of truth."
    }
    finally { Pop-Location }
}
catch {
    Write-Host "`n[FAIL] $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally {
    Stop-Transcript | Out-Null
    Write-Host "`nReport saved: $ReportPath" -ForegroundColor Green
}

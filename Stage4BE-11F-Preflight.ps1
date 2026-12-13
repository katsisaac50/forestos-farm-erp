[CmdletBinding()]
param(
    [string]$RepoRoot = (Get-Location).Path
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path $RepoRoot).Path
$ApiRoot = Join-Path $RepoRoot "apps\api"
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$ReportDir = Join-Path $RepoRoot "reports"
New-Item -ItemType Directory -Path $ReportDir -Force | Out-Null
$ReportPath = Join-Path $ReportDir "ForestOS_Stage4BE-11F_Preflight_$Stamp.txt"

Start-Transcript -Path $ReportPath -Force | Out-Null
try {
    Write-Host "`n========== STAGE 4BE-11F: READ-ONLY PREFLIGHT ==========" -ForegroundColor Cyan
    Write-Host "Repository: $RepoRoot"
    Write-Host "API root:   $ApiRoot"
    if (-not (Test-Path $ApiRoot)) { throw "apps\api was not found. Run this script from the ForestOS repository root." }

    Push-Location $RepoRoot
    try {
        Write-Host "`n--- 1. Git checkpoint and working-tree preservation ---" -ForegroundColor Yellow
        git log -1 --oneline
        git status --short
        Write-Host "`nTracked change summary:"
        git diff --stat
        Write-Host "`nStaged change summary:"
        git diff --cached --stat

        $TargetDirs = @(
            "src\field-inspections",
            "src\corrective-actions"
        )

        foreach ($RelativeDir in $TargetDirs) {
            $FullDir = Join-Path $ApiRoot $RelativeDir
            Write-Host "`n--- 2. Target inventory: $RelativeDir ---" -ForegroundColor Yellow
            if (-not (Test-Path $FullDir)) {
                Write-Host "[MISSING] $FullDir" -ForegroundColor Red
                continue
            }

            Get-ChildItem -Path $FullDir -Recurse -File |
                Where-Object { $_.Extension -in @(".ts", ".tsx") } |
                Sort-Object FullName |
                ForEach-Object {
                    $Rel = $_.FullName.Substring($RepoRoot.Length).TrimStart('\')
                    Write-Host "`nFILE: $Rel"
                    $Lines = Get-Content -LiteralPath $_.FullName
                    $Hits = Select-String -LiteralPath $_.FullName -Pattern `
                        "organizationId|OrganizationAccessService|resolveContext|organizationFilter|X-Organization-Id|findById|findOne|\.find\(|updateOne|findOneAndUpdate|create\(|@Module|imports:|providers:|controllers:|describe\(" `
                        -CaseSensitive:$false
                    if ($Hits) {
                        $Hits | Select-Object -First 100 | ForEach-Object {
                            "{0,5}: {1}" -f $_.LineNumber, $_.Line.Trim()
                        } | Write-Host
                    } else {
                        Write-Host "[No selected contract patterns found]"
                    }
                }
        }

        Write-Host "`n--- 3. Nearby organization authorization patterns ---" -ForegroundColor Yellow
        $PatternFiles = @(
            "src\organizations\organization-access.service.ts",
            "src\organizations\organization-context.ts",
            "src\common\organization-scope.ts"
        )
        foreach ($Relative in $PatternFiles) {
            $Full = Join-Path $ApiRoot $Relative
            if (Test-Path $Full) {
                Write-Host "`nFILE: apps\api\$Relative"
                Select-String -LiteralPath $Full -Pattern `
                    "resolveContext|organizationFilter|OrganizationContext|organizationId|hasOrganizationRole" `
                    -CaseSensitive:$false |
                    Select-Object -First 80 |
                    ForEach-Object { "{0,5}: {1}" -f $_.LineNumber, $_.Line.Trim() } |
                    Write-Host
            } else {
                Write-Host "[Not at expected path] apps\api\$Relative"
            }
        }

        Write-Host "`n--- 4. Existing target tests and package test command ---" -ForegroundColor Yellow
        Get-ChildItem -Path (Join-Path $ApiRoot "src") -Recurse -File -Filter "*.spec.ts" |
            Where-Object {
                $_.FullName -match "field-inspections|corrective-actions|organization"
            } |
            ForEach-Object { $_.FullName.Substring($RepoRoot.Length).TrimStart('\') }

        $PackageJson = Join-Path $ApiRoot "package.json"
        if (Test-Path $PackageJson) {
            $Pkg = Get-Content -LiteralPath $PackageJson -Raw | ConvertFrom-Json
            Write-Host "`nAPI test script: $($Pkg.scripts.test)"
            Write-Host "API build script: $($Pkg.scripts.build)"
        }

        Write-Host "`n--- 5. Safety declaration ---" -ForegroundColor Yellow
        Write-Host "[PASS] Read-only inspection only."
        Write-Host "[PASS] No source files edited."
        Write-Host "[PASS] No database connection or database operation attempted."
        Write-Host "[PASS] No Git staging, commit, reset, clean, checkout, or deletion performed."
        Write-Host "`nPreflight complete. Review findings before any implementation."
    }
    finally {
        Pop-Location
    }
}
catch {
    Write-Host "`n[FAIL] $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally {
    Stop-Transcript | Out-Null
    Write-Host "`nReport saved: $ReportPath" -ForegroundColor Green
}

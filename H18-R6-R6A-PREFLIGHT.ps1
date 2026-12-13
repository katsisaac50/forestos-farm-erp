
$ErrorActionPreference = "Stop"

$Repo = "C:\Users\katon\Downloads\ForestOS_Phase13_Workforce_Labour_Productivity"

if (-not (Test-Path $Repo)) {
    throw "ForestOS repository not found."
}

Set-Location $Repo

$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$Dir = Join-Path $Repo "reports"

New-Item -ItemType Directory -Path $Dir -Force | Out-Null

$Report = Join-Path $Dir "ForestOS_H18-R6-R6A_PREFLIGHT_$Stamp.txt"

function Log($Value) {
    Add-Content -LiteralPath $Report -Value ([string]$Value)
}

function Section($Name) {
    Log ""
    Log ("=" * 75)
    Log $Name
    Log ("=" * 75)
}

Log "FORESTOS H18-R6-R6A"
Log "INVESTMENT IMPLEMENTATION PREFLIGHT"
Log "Generated: $(Get-Date -Format o)"
Log "READ ONLY"

Section "1. GIT BASELINE"

$Branch = git branch --show-current 2>&1
$Head = git rev-parse HEAD 2>&1
$Status = git status --short --untracked-files=all 2>&1
$Staged = git diff --cached --name-status 2>&1

Log "BRANCH"
foreach ($Line in $Branch) { Log $Line }

Log "HEAD"
foreach ($Line in $Head) { Log $Line }

Log "WORKING TREE"
foreach ($Line in $Status) { Log $Line }

Log "STAGED FILES"
foreach ($Line in $Staged) { Log $Line }

Section "2. INVESTMENT AND SECURITY SOURCE"

$Files = @(
    "apps\api\src\investment\investment.schema.ts",
    "apps\api\src\investment\investment.service.ts",
    "apps\api\src\investment\investment.controller.ts",
    "apps\api\src\investment\investment.module.ts",
    "apps\api\src\organizations\organization-access.service.ts",
    "apps\api\src\organizations\organization-context.ts",
    "apps\api\src\organizations\organization-scope.ts",
    "apps\api\src\organizations\organization-authorization.ts",
    "apps\api\src\organizations\organizations.module.ts",
    "apps\api\src\audit\audit.service.ts",
    "apps\api\src\cashflow\cashflow.controller.ts",
    "apps\api\src\cashflow\cashflow.service.ts",
    "apps\api\src\cashflow\cashflow.module.ts",
    "apps\web\src\lib\api.ts",
    "apps\web\src\lib\session-context.tsx"
)

foreach ($Relative in $Files) {

    $Full = Join-Path $Repo $Relative

    Log ""
    Log "FILE: $Relative"

    if (Test-Path -LiteralPath $Full -PathType Leaf) {

        $Hash = Get-FileHash -LiteralPath $Full -Algorithm SHA256

        Log "STATUS: PRESENT"
        Log "SHA256: $($Hash.Hash)"
        Log "CONTENT BEGIN"

        $Number = 0

        foreach ($Line in [System.IO.File]::ReadAllLines($Full)) {
            $Number++
            Log ("{0,5}: {1}" -f $Number, $Line)
        }

        Log "CONTENT END"
    }
    else {
        Log "STATUS: MISSING"
    }
}

Section "3. INVESTMENT FRONTEND DISCOVERY"

$Web = Join-Path $Repo "apps\web\src"

if (Test-Path $Web) {

    $Frontend = Get-ChildItem -LiteralPath $Web -Recurse -File |
        Where-Object {
            $_.Extension -in @(".tsx", ".ts", ".jsx", ".js") -and
            $_.FullName -notmatch "node_modules|\.next"
        }

    foreach ($File in $Frontend) {

        $Found = Select-String -LiteralPath $File.FullName -Pattern "investment/scenarios|investment/decisions|Investment Analysis|owner-only|finance access"

        foreach ($Match in $Found) {
            $Relative = $Match.Path.Substring($Repo.Length).TrimStart("\")
            Log "$Relative : $($Match.LineNumber) : $($Match.Line.Trim())"
        }
    }
}

Section "4. INVESTMENT TEST INVENTORY"

$Api = Join-Path $Repo "apps\api\src"

$Tests = Get-ChildItem -LiteralPath $Api -Recurse -File |
    Where-Object {
        $_.FullName -match "[\\/]investment[\\/]" -and
        $_.Name -match "\.(spec|test)\.ts$"
    }

if ($Tests) {
    foreach ($Test in $Tests) {
        Log "TEST: $($Test.FullName)"
        Log "SHA256: $((Get-FileHash $Test.FullName -Algorithm SHA256).Hash)"
        Log "CONTENT BEGIN"

        foreach ($Line in [System.IO.File]::ReadAllLines($Test.FullName)) {
            Log $Line
        }

        Log "CONTENT END"
    }
}
else {
    Log "No Investment-specific test files found."
}

Section "5. PACKAGE SCRIPTS"

$Packages = @(
    "apps\api\package.json",
    "package.json"
)

foreach ($Relative in $Packages) {

    $Full = Join-Path $Repo $Relative

    Log "PACKAGE: $Relative"

    if (Test-Path $Full) {
        $Package = Get-Content -LiteralPath $Full -Raw | ConvertFrom-Json
        Log ($Package.scripts | ConvertTo-Json -Depth 10)
    }
    else {
        Log "PACKAGE NOT FOUND"
    }
}

Section "6. SAFETY"

Log "No source files edited."
Log "No database connection opened."
Log "No database records changed."
Log "No indexes changed."
Log "No migrations executed."
Log "No Git staging or commits performed."

Section "7. COMPLETION"

Log "REPORT: $Report"

Write-Host ""
Write-Host "H18-R6-R6A COMPLETED" -ForegroundColor Green
Write-Host "REPORT: $Report" -ForegroundColor Cyan
Write-Host "READ-ONLY: NO SOURCE OR DATABASE CHANGES" -ForegroundColor Yellow

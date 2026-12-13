
$ErrorActionPreference = "Stop"

$Stage = "Stage4YB1J"
$Timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$Root = (Get-Location).Path
$ReportDir = Join-Path $Root "diagnostic-reports"
$Report = Join-Path $ReportDir "ForestOS_${Stage}_$Timestamp.txt"

New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null
Start-Transcript -Path $Report -Force | Out-Null

try {
    Write-Host "`n========== STAGE4YB1J START ==========" -ForegroundColor Cyan

    $TaskPage = Join-Path $Root "apps\web\src\app\(app)\tasks\page.tsx"
    $Service = Join-Path $Root "apps\api\src\tasks\tasks.service.ts"
    $Controller = Join-Path $Root "apps\api\src\tasks\tasks.controller.ts"
    $CreateDto = Join-Path $Root "apps\api\src\tasks\dto.ts"
    $UpdateDto = Join-Path $Root "apps\api\src\tasks\dto.ts"
    $TestFile = Join-Path $Root "apps\api\src\tasks\tasks.service.spec.ts"

    $Files = @($TaskPage,$Service,$Controller,$CreateDto,$UpdateDto,$TestFile)

    foreach ($File in $Files) {
        if (-not (Test-Path -LiteralPath $File)) {
            throw "Missing required file: $File"
        }
    }

    Write-Host "`n--- FRONTEND CONTRACT ---" -ForegroundColor Yellow

    $Frontend = [System.IO.File]::ReadAllText($TaskPage)

    $Checks = @(
        @{ Name="Worker assignment"; Pattern="responsibleWorkerId" },
        @{ Name="Evidence reference"; Pattern="evidenceReference" },
        @{ Name="Worker edit payload"; Pattern="editState.responsibleWorkerId" },
        @{ Name="Budget edit payload"; Pattern="Number\(editState.budgetUgx\)" },
        @{ Name="Actual cost edit payload"; Pattern="Number\(editState.actualCostUgx\)" },
        @{ Name="Due date edit payload"; Pattern="editState.dueDate" }
    )

    foreach ($Check in $Checks) {
        $Passed = $Frontend -match $Check.Pattern
        Write-Host "$($Check.Name): $Passed"
        if (-not $Passed) {
            throw "Frontend check failed: $($Check.Name)"
        }
    }

    Write-Host "`n--- BACKEND SOURCE REVIEW ---" -ForegroundColor Yellow

    Select-String -LiteralPath $Controller -Pattern "@Get|@Post|@Patch|assignable-workers"
    Select-String -LiteralPath $Service -Pattern "TaskSequence|TK-|responsibleWorkerId|organizationId"

    Write-Host "`n--- CREATE DTO ---" -ForegroundColor Yellow
    Get-Content -LiteralPath $CreateDto

    Write-Host "`n--- UPDATE DTO ---" -ForegroundColor Yellow
    Get-Content -LiteralPath $UpdateDto

    Write-Host "`n--- TASK SERVICE TESTS ---" -ForegroundColor Yellow

    Push-Location (Join-Path $Root "apps\api")
    try {
        npm test -- --runInBand src/tasks/tasks.service.spec.ts
        if ($LASTEXITCODE -ne 0) {
            throw "TasksService tests failed."
        }
    }
    finally {
        Pop-Location
    }

    Write-Host "`n--- API PRODUCTION BUILD ---" -ForegroundColor Yellow

    npm --prefix apps/api run build
    if ($LASTEXITCODE -ne 0) {
        throw "API production build failed."
    }

    Write-Host "`n--- GIT DIFF CHECK ---" -ForegroundColor Yellow

    git diff --check
    if ($LASTEXITCODE -ne 0) {
        throw "Git diff check failed."
    }

    Write-Host "`n========== STAGE4YB1J PASSED ==========" -ForegroundColor Green
}
catch {
    Write-Host "`nSTAGE STOPPED: $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally {
    Stop-Transcript | Out-Null
    Write-Host "`nReport: $Report" -ForegroundColor Cyan
}

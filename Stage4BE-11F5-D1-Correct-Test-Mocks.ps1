# Stage4BE-11F5-D1 - Correct two test mocks only
$ErrorActionPreference = "Stop"
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$ReportDir = "reports"
$BackupRoot = "backups\Stage4BE-11F5-D1_$Stamp"
New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null
$Report = Join-Path $ReportDir "ForestOS_Stage4BE-11F5-D1_$Stamp.txt"
Start-Transcript -Path $Report -Force | Out-Null
$Targets = @(
 "apps\api\src\field-inspections\field-inspections.service.spec.ts",
 "apps\api\src\corrective-actions\corrective-actions.service.spec.ts"
)
try {
 Write-Host "========== STAGE4BE-11F5-D1: TEST MOCK CORRECTION ==========" -ForegroundColor Cyan
 foreach($f in $Targets){ if(!(Test-Path $f)){ throw "Expected focused test file missing: $f" } }
 $field = Get-Content -LiteralPath $Targets[0] -Raw
 $corrective = Get-Content -LiteralPath $Targets[1] -Raw
$oldField = 'const chain: any = { session: jest.fn().mockReturnThis() };'
$newField = 'const chain: any = { session: jest.fn().mockResolvedValue(null) };'
$oldCorrective = 'const chain: any = { limit: jest.fn().mockResolvedValue([]) };'
$newCorrective = 'const chain: any = { limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) };'
 if(([regex]::Matches($field,[regex]::Escape($oldField))).Count -ne 1){ throw "Field inspection mock anchor not unique; no changes made." }
 if(([regex]::Matches($corrective,[regex]::Escape($oldCorrective))).Count -ne 1){ throw "Corrective analytics mock anchor not unique; no changes made." }
 foreach($f in $Targets){
   $dest=Join-Path $BackupRoot $f
   New-Item -ItemType Directory -Force -Path (Split-Path $dest -Parent) | Out-Null
   Copy-Item -LiteralPath $f -Destination $dest
 }
 $field = $field.Replace($oldField,$newField)
 $corrective = $corrective.Replace($oldCorrective,$newCorrective)
 Set-Content -LiteralPath $Targets[0] -Value $field -Encoding UTF8
 Set-Content -LiteralPath $Targets[1] -Value $corrective -Encoding UTF8
 Write-Host "[PASS] Backups created: $BackupRoot" -ForegroundColor Green
 Write-Host "[UPDATED] Field inspection submit query mock resolves null."
 Write-Host "[UPDATED] Corrective analytics mock implements limit().lean()."
 Write-Host "`n========== RUN FOCUSED TESTS ==========" -ForegroundColor Cyan
 npm --prefix apps/api test -- --runInBand --runTestsByPath `
   src/field-inspections/field-inspections.controller.spec.ts `
   src/field-inspections/field-inspections.service.spec.ts `
   src/corrective-actions/corrective-actions.controller.spec.ts `
   src/corrective-actions/corrective-actions.service.spec.ts
 if($LASTEXITCODE -ne 0){ throw "Focused tenant tests still fail. Preserve output; do not change production code without a demonstrated defect." }
 Write-Host "`n[PASS] All focused tenant tests passed." -ForegroundColor Green
}
catch {
 Write-Host "`n[FAIL] $($_.Exception.Message)" -ForegroundColor Red
 throw
}
finally { Stop-Transcript | Out-Null }
Write-Host "`nReport: $Report"

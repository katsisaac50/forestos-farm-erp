$ErrorActionPreference = 'Stop'
$Root = (Get-Location).Path
$Page = Join-Path $Root 'apps/web/src/app/(app)/tasks/page.tsx'
$Stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$BackupRoot = Join-Path $Root "backups/Stage4YB1P_$Stamp"
$Backup = Join-Path $BackupRoot 'apps/web/src/app/(app)/tasks/page.tsx'
$ReportRoot = Join-Path $Root 'reports'
New-Item -ItemType Directory -Force -Path $ReportRoot | Out-Null
$Report = Join-Path $ReportRoot "ForestOS_Stage4YB1P_$Stamp.txt"
Start-Transcript -Path $Report -Force | Out-Null
try {
    Write-Host "========== STAGE4YB1P: TASK EDITOR CONSOLIDATION ==========" -ForegroundColor Cyan
    if (-not (Test-Path -LiteralPath $Page)) { throw "Tasks page not found: $Page" }
    $Source = Get-Content -Raw -LiteralPath $Page
    foreach ($Token in @('editState.priority', 'editState.status', 'editState.actualCostUgx', 'Save all changes', 'Confirm archive', '/tasks/archived', 'restoreTask')) {
        if (-not $Source.Contains($Token)) { throw "Preflight missing required source marker: $Token. No source was changed." }
    }
    if ($Source.Contains('TASK_EDITOR_CONSOLIDATION_V1')) { throw 'Consolidation marker already exists; refusing to apply twice.' }
    Write-Host '[PASS] Current archive-enabled task page and full editor detected.' -ForegroundColor Green

    $NodePatch = @'
const fs = require('fs');
const file = process.argv[2] || process.argv[1];
let s = fs.readFileSync(file, 'utf8');
function once(label, fn) {
  const before = s;
  s = fn(s);
  if (s === before) throw new Error(`${label}: no change made; source not written.`);
}
function replaceCell(label, predicate, replacement) {
  const re = /<td\b[\s\S]*?<\/td>/g;
  const matches = [...s.matchAll(re)];
  const found = matches.filter(m => predicate(m[0]));
  if (found.length !== 1) throw new Error(`${label}: expected exactly one matching table cell, found ${found.length}. No source was written.`);
  const m = found[0];
  s = s.slice(0, m.index) + replacement + s.slice(m.index + m[0].length);
}

// Priority and status are displayed as read-only values in the register.
replaceCell('priority cell', b => b.includes('editState.priority'),
  '<td style={tdLeft}><Badge label={x.priority} tone={priorityTone(x.priority)} /></td>');
replaceCell('status cell', b => b.includes('editState.status'),
  '<td style={tdLeft}><Badge label={x.status} tone={statusTone(x.status)} /></td>');
replaceCell('actual-cost cell', b => b.includes('editState.actualCostUgx'),
  '<td style={{ ...tdRight, fontWeight: 600 }}>{(x.actualCostUgx ?? 0).toLocaleString()}</td>');

// Keep the existing action cell unchanged: Edit opens the full editor; Complete, Archive and Restore remain workflow actions.
// The row no longer has an inline editing state; the full editor remains the only editor.
once('remove row-level isEditing state', input => {
  const re = /\s*const isEditing = editing === x\._id;\r?\n/;
  if (!re.test(input)) throw new Error('row-level isEditing declaration not found');
  return input.replace(re, '\n');
});

// Add an idempotency/verification marker near the task table heading.
once('add consolidation marker', input => {
  const anchor = '<h2 style={{ margin: 0 }}>Task register</h2>';
  if (input.split(anchor).length !== 2) throw new Error('Task register heading anchor must occur exactly once');
  return input.replace(anchor, '<h2 style={{ margin: 0 }}>Task register</h2>{/* TASK_EDITOR_CONSOLIDATION_V1: single authoritative full editor */}');
});

// Structural verification before the file is written.
for (const token of ['Save all changes', 'startEdit(x)', 'viewMode === \'archived\'', 'restoreTask(x)', 'Confirm archive', 'TASK_EDITOR_CONSOLIDATION_V1']) {
  if (!s.includes(token)) throw new Error(`post-patch verification missing: ${token}`);
}
const tableStart = s.indexOf('{visibleRows.map');
const tableEnd = s.indexOf('</tbody>', tableStart);
if (tableStart < 0 || tableEnd < 0) throw new Error('task table boundaries could not be verified');
const tableBody = s.slice(tableStart, tableEnd);
for (const token of ['editState.priority', 'editState.status', 'editState.actualCostUgx', 'const isEditing =']) {
  if (tableBody.includes(token)) throw new Error(`inline editor residue detected in task table: ${token}`);
}
fs.writeFileSync(file, s, 'utf8');
console.log('[PASS] Inline table editing removed. Full task editor retained as the only editing interface.');
console.log('[PASS] Active/archived lifecycle actions, quick completion, and archive/restore controls preserved.');
'@

    # Preserve the exact live source before any modification.
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Backup) | Out-Null
    Copy-Item -LiteralPath $Page -Destination $Backup
    Write-Host "[PASS] Pre-change backup created: $Backup" -ForegroundColor Green

    # The Node patch performs all anchor checks before its single final write.
    $NodePatch | node - $Page
    if ($LASTEXITCODE -ne 0) { throw 'Guarded task editor patch failed. The pre-change backup is preserved.' }

    Write-Host "`n========== WEB PRODUCTION BUILD ==========" -ForegroundColor Cyan
    npm --prefix apps/web run build
    if ($LASTEXITCODE -ne 0) { throw 'Web production build failed. Keep the existing Stage4YB1O backup and inspect the first build error.' }

    Write-Host "`n========== GIT DIFF CHECK ==========" -ForegroundColor Cyan
    git diff --check
    if ($LASTEXITCODE -ne 0) { throw 'git diff --check failed.' }

    $Final = Get-Content -Raw -LiteralPath $Page
    foreach ($Token in @('TASK_EDITOR_CONSOLIDATION_V1', 'Save all changes', 'startEdit(x)', 'Confirm archive', 'restoreTask(x)', '/tasks/archived')) {
        if (-not $Final.Contains($Token)) { throw "Final verification failed: missing $Token" }
    }
    $TableStart = $Final.IndexOf('{visibleRows.map')
    $TableEnd = $Final.IndexOf('</tbody>', $TableStart)
    if ($TableStart -lt 0 -or $TableEnd -lt 0) { throw 'Final verification could not locate task table boundaries.' }
    $TableBody = $Final.Substring($TableStart, $TableEnd - $TableStart)
    foreach ($Token in @('editState.priority', 'editState.status', 'editState.actualCostUgx', 'const isEditing =')) {
        if ($TableBody.Contains($Token)) { throw "Final verification failed: inline editor residue $Token" }
    }
    Write-Host '[PASS] One full editor remains; inline table editor removed.' -ForegroundColor Green
    Write-Host '[PASS] Archive/restore and task lifecycle actions preserved.' -ForegroundColor Green
    Write-Host "STAGE4YB1P PASSED. Report: $Report" -ForegroundColor Green
}
catch {
    Write-Host "`nSTAGE4YB1P STOPPED: $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally { Stop-Transcript | Out-Null }

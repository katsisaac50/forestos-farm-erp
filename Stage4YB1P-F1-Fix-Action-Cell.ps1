$ErrorActionPreference = 'Stop'
$Root = (Get-Location).Path
$Page = Join-Path $Root 'apps/web/src/app/(app)/tasks/page.tsx'
$Stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$Backup = Join-Path $Root "backups/Stage4YB1P_F1_$Stamp/apps/web/src/app/(app)/tasks/page.tsx"
$ReportRoot = Join-Path $Root 'reports'
New-Item -ItemType Directory -Force -Path $ReportRoot | Out-Null
$Report = Join-Path $ReportRoot "ForestOS_Stage4YB1P_F1_$Stamp.txt"
Start-Transcript -Path $Report -Force | Out-Null
try {
    Write-Host '========== STAGE4YB1P-F1: FIX TABLE ACTION CELL ==========' -ForegroundColor Cyan
    if (-not (Test-Path -LiteralPath $Page)) { throw "Tasks page not found: $Page" }
    $Source = Get-Content -Raw -LiteralPath $Page
    if (-not $Source.Contains('TASK_EDITOR_CONSOLIDATION_V1')) { throw 'Consolidation marker missing; refusing to patch an unexpected source version.' }
    if ($Source.Contains('const isEditing = editing === x._id;')) { throw 'Row-level isEditing declaration is still present; inspect source before proceeding.' }
    if (-not $Source.Contains('Save all changes')) { throw 'Full editor save action missing.' }
    Write-Host '[PASS] Partially consolidated task page identified.' -ForegroundColor Green

    $NodePatch = @'
const fs = require('fs');
const file = process.argv[2];
let s = fs.readFileSync(file, 'utf8');
const re = /<td style=\{\{ \.\.\.tdLeft, whiteSpace: 'nowrap' \}\}>\s*\{isEditing \? \([\s\S]*?<\/td>/g;
const matches = [...s.matchAll(re)];
if (matches.length !== 1) throw new Error(`task action cell: expected exactly one inline-editor action cell, found ${matches.length}; no source written`);
const replacement = `<td style={{ ...tdLeft, whiteSpace: 'nowrap' }}>
                          {viewMode === 'archived' ? (
                            <button className="btn" disabled={archiveBusy} onClick={() => void restoreTask(x)}>Restore</button>
                          ) : (
                            <>
                              {x.status !== 'Completed' && x.status !== 'Cancelled' && (
                                <button
                                  className="btn"
                                  onClick={() => void quickStatus(x, 'Completed')}
                                  title="Mark complete"
                                  style={{ marginRight: 6 }}
                                >
                                  ✔
                                </button>
                              )}
                              <button className="btn" onClick={() => startEdit(x)} style={{ marginRight: 6 }}>Edit</button>
                              {canManageArchive && <button className="btn" onClick={() => { setArchiveTarget(x); setArchiveReason(''); setError(''); }}>Archive</button>}
                            </>
                          )}
                        </td>`;
const m = matches[0];
s = s.slice(0, m.index) + replacement + s.slice(m.index + m[0].length);
const start = s.indexOf('{visibleRows.map');
const end = s.indexOf('</tbody>', start);
if (start < 0 || end < 0) throw new Error('task table boundaries missing after patch');
const body = s.slice(start, end);
for (const token of ['isEditing', 'saveEdit(x._id)', 'editState.priority', 'editState.status', 'editState.actualCostUgx']) {
  if (body.includes(token)) throw new Error(`inline editor residue remains in table: ${token}`);
}
for (const token of ['startEdit(x)', 'quickStatus(x, \'Completed\')', 'restoreTask(x)', 'canManageArchive &&', 'Save all changes', 'TASK_EDITOR_CONSOLIDATION_V1']) {
  if (!s.includes(token)) throw new Error(`required workflow/editor marker missing: ${token}`);
}
fs.writeFileSync(file, s, 'utf8');
console.log('[PASS] Inline Save/Cancel branch removed from task row actions.');
console.log('[PASS] Edit, quick completion, archive and restore actions preserved.');
console.log('[PASS] Full task editor remains the only task editing interface.');
'@

    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Backup) | Out-Null
    Copy-Item -LiteralPath $Page -Destination $Backup
    Write-Host "[PASS] Current-state backup created: $Backup" -ForegroundColor Green
    $NodePatch | node - $Page
    if ($LASTEXITCODE -ne 0) { throw 'Guarded action-cell patch failed. Backup preserved.' }

    Write-Host "`n========== WEB PRODUCTION BUILD ==========" -ForegroundColor Cyan
    npm --prefix apps/web run build
    if ($LASTEXITCODE -ne 0) { throw 'Web production build failed. Preserve both Stage4YB1P backups and inspect the first TypeScript/build error.' }

    Write-Host "`n========== GIT DIFF CHECK ==========" -ForegroundColor Cyan
    git diff --check
    if ($LASTEXITCODE -ne 0) { throw 'git diff --check failed.' }

    $Final = Get-Content -Raw -LiteralPath $Page
    $TableStart = $Final.IndexOf('{visibleRows.map')
    $TableEnd = $Final.IndexOf('</tbody>', $TableStart)
    if ($TableStart -lt 0 -or $TableEnd -lt 0) { throw 'Final task table boundaries could not be verified.' }
    $Table = $Final.Substring($TableStart, $TableEnd - $TableStart)
    foreach ($Token in @('isEditing', 'saveEdit(x._id)', 'editState.priority', 'editState.status', 'editState.actualCostUgx')) {
        if ($Table.Contains($Token)) { throw "Final verification failed: inline editor residue $Token" }
    }
    foreach ($Token in @('startEdit(x)', 'quickStatus(x, ''Completed'')', 'restoreTask(x)', 'Save all changes', 'TASK_EDITOR_CONSOLIDATION_V1')) {
        if (-not $Final.Contains($Token)) { throw "Final verification failed: missing $Token" }
    }
    Write-Host '[PASS] Single-editor contract verified.' -ForegroundColor Green
    Write-Host '[PASS] Task lifecycle actions verified.' -ForegroundColor Green
    Write-Host "STAGE4YB1P-F1 PASSED. Report: $Report" -ForegroundColor Green
}
catch {
    Write-Host "`nSTAGE4YB1P-F1 STOPPED: $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally { Stop-Transcript | Out-Null }

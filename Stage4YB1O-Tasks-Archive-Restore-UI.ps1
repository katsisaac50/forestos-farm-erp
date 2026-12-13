$ErrorActionPreference = "Stop"

$Root = (Get-Location).Path
$Page = Join-Path $Root "apps\web\src\app\(app)\tasks\page.tsx"
$Reports = Join-Path $Root "reports"
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$Report = Join-Path $Reports "ForestOS_Stage4YB1O_$Stamp.txt"
$BackupDir = Join-Path $Root "backups\Stage4YB1O_$Stamp"

if (-not (Test-Path $Page)) { throw "Tasks page not found: $Page. Run this script from the ForestOS project root." }
if (-not (Test-Path (Join-Path $Root "apps\web\src\lib\session-context.tsx"))) { throw "Session context file is missing." }
if (-not (Test-Path (Join-Path $Root "apps\web\package.json"))) { throw "Web package.json is missing." }
New-Item -ItemType Directory -Force -Path $Reports | Out-Null

Start-Transcript -Path $Report -Force | Out-Null
try {
    Write-Host "`n========== STAGE4YB1O: PREFLIGHT ==========" -ForegroundColor Cyan

    $NodePatch = @'
const fs = require("fs");
const path = "apps/web/src/app/(app)/tasks/page.tsx";
const sessionPath = "apps/web/src/lib/session-context.tsx";
let source = fs.readFileSync(path, "utf8");
const originalEol = source.includes("\r\n") ? "\r\n" : "\n";
source = source.replace(/\r\n/g, "\n");
const session = fs.readFileSync(sessionPath, "utf8");

function count(haystack, needle) {
  return haystack.split(needle).length - 1;
}
function replaceOnce(text, oldText, newText, label) {
  const n = count(text, oldText);
  if (n !== 1) throw new Error(`${label}: expected exactly one anchor, found ${n}. No source was written.`);
  return text.replace(oldText, newText);
}
function insertAfter(text, anchor, addition, label) {
  return replaceOnce(text, anchor, anchor + addition, label);
}

// Confirm the existing session contract before changing the page.
if (!session.includes("export function useSession") && !session.includes("export const useSession")) {
  throw new Error("useSession hook was not found in session-context.tsx.");
}
if (!session.includes("activeOrganizationId") || !session.includes("organizations:")) {
  throw new Error("Expected active organization session contract was not found.");
}
if (!session.includes("roles: string[]")) {
  throw new Error("Expected organization roles array was not found in session context.");
}

// Refuse to re-apply or patch an unexpected page revision.
if (source.includes("Stage4YB1O archive view")) {
  throw new Error("Stage4YB1O markers already exist; refusing to apply twice.");
}
const required = [
  "import { useEffect, useState } from 'react';",
  "type Task = {",
  "  updatedAt: string;",
  "export default function Tasks() {",
  "  const [rows, setRows] = useState<Task[]>([]);",
  "  async function load() {",
  "  useEffect(() => {\n    void load();\n  }, []);",
  "  const filtered = rows.filter(r => {",
  "        {/* Filters */}",
  "        {/* Task table */}",
  "        <Callout title=\"Task accountability discipline\">"
];
for (const anchor of required) {
  if (count(source, anchor) !== 1) throw new Error(`Preflight anchor missing or duplicated: ${anchor.slice(0, 90)}`);
}

// Prepare the entire edit in memory. The original file is not written until all anchors pass.
source = replaceOnce(
  source,
  "import { useEffect, useState } from 'react';",
  "import { useEffect, useState } from 'react';\nimport { useSession } from '@/lib/session-context';",
  "session hook import"
);

source = replaceOnce(
  source,
  "  updatedAt: string;\n};",
  "  updatedAt: string;\n  isArchived?: boolean;\n  archivedAt?: string;\n  archivedBy?: string;\n  archiveReason?: string;\n  restoredAt?: string;\n  restoredBy?: string;\n};",
  "task archive metadata type"
);

source = insertAfter(
  source,
  "  const [rows, setRows] = useState<Task[]>([]);",
  "\n  const [archivedRows, setArchivedRows] = useState<Task[]>([]);\n  const [viewMode, setViewMode] = useState<'active' | 'archived'>('active');\n  const [archiveTarget, setArchiveTarget] = useState<Task | null>(null);\n  const [archiveReason, setArchiveReason] = useState('');\n  const [archiveBusy, setArchiveBusy] = useState(false);\n  const { organizations, activeOrganizationId } = useSession();\n  const activeOrganization = organizations.find((org) => {\n    const item = org as unknown as Record<string, unknown>;\n    return item.id === activeOrganizationId || item.organizationId === activeOrganizationId || item._id === activeOrganizationId;\n  });\n  const organizationRoles = (activeOrganization as unknown as { roles?: string[] } | undefined)?.roles ?? [];\n  const canManageArchive = organizationRoles.some((role) => role === 'owner' || role === 'admin');",
  "archive view and permission state"
);

source = replaceOnce(
  source,
  "  useEffect(() => {\n    void load();\n  }, []);",
  "  useEffect(() => {\n    void load();\n  }, []);\n\n  // Stage4YB1O archive view: the API independently enforces owner/admin permissions.\n  useEffect(() => {\n    if (viewMode !== 'archived' || !canManageArchive) return;\n    let cancelled = false;\n    getData<Task[]>('/tasks/archived')\n      .then((items) => { if (!cancelled) setArchivedRows(items); })\n      .catch((e) => {\n        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load archived tasks.');\n      });\n    return () => { cancelled = true; };\n  }, [viewMode, canManageArchive]);",
  "archived task loader"
);

source = insertAfter(
  source,
  "  async function quickStatus(x: Task, status: string) {",
  "",
  "quick status anchor check"
);
// Insert archive handlers immediately before quickStatus.
source = replaceOnce(
  source,
  "  async function quickStatus(x: Task, status: string) {",
  "  async function submitArchive() {\n    if (!archiveTarget) return;\n    const reason = archiveReason.trim();\n    if (reason.length < 3) {\n      setError('Please provide an archive reason of at least 3 characters.');\n      return;\n    }\n    setArchiveBusy(true);\n    setError('');\n    try {\n      await patchData(`/tasks/${archiveTarget._id}/archive`, { reason });\n      setNotice(`Task ${archiveTarget.taskId} archived.`);\n      setArchiveTarget(null);\n      setArchiveReason('');\n      await load();\n      setTimeout(() => setNotice(''), 4000);\n    } catch (e) {\n      setError(e instanceof Error ? e.message : 'Could not archive task.');\n    } finally {\n      setArchiveBusy(false);\n    }\n  }\n\n  async function restoreTask(task: Task) {\n    setArchiveBusy(true);\n    setError('');\n    try {\n      await patchData(`/tasks/${task._id}/restore`, {});\n      setNotice(`Task ${task.taskId} restored.`);\n      setArchivedRows((current) => current.filter((item) => item._id !== task._id));\n      await load();\n      setTimeout(() => setNotice(''), 4000);\n    } catch (e) {\n      setError(e instanceof Error ? e.message : 'Could not restore task.');\n    } finally {\n      setArchiveBusy(false);\n    }\n  }\n\n  async function quickStatus(x: Task, status: string) {",
  "archive and restore handlers"
);

source = replaceOnce(
  source,
  "  const filtered = rows.filter(r => {",
  "  const sourceRows = viewMode === 'archived' ? archivedRows : rows;\n  const filtered = sourceRows.filter(r => {",
  "active/archived filter source"
);

source = replaceOnce(
  source,
  "        {/* Filters */}",
  "        {/* Stage4YB1O archive view */}\n        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', margin: '8px 0 16px' }}>\n          <div>\n            <h2 style={{ margin: 0, fontSize: 18 }}>Task lifecycle</h2>\n            <p className=\"muted\" style={{ margin: '4px 0 0', fontSize: 13 }}>Archived tasks are retained for audit and can be restored by organisation owners or administrators.</p>\n          </div>\n          <div style={{ display: 'flex', gap: 8 }}>\n            <button type=\"button\" className={viewMode === 'active' ? 'btn btn-primary' : 'btn'} onClick={() => { setViewMode('active'); setEditing(null); setError(''); }}>Active tasks ({rows.length})</button>\n            {canManageArchive && <button type=\"button\" className={viewMode === 'archived' ? 'btn btn-primary' : 'btn'} onClick={() => { setViewMode('archived'); setEditing(null); setError(''); }}>Archived ({archivedRows.length})</button>}\n          </div>\n        </div>\n\n        {/* Filters */}",
  "task lifecycle view controls"
);

source = replaceOnce(
  source,
  "        {/* Task table */}",
  "        {archiveTarget && (\n          <section className=\"panel\" style={{ marginBottom: 16, border: '1px solid var(--border, #d1d5db)', padding: 18 }}>\n            <h3 style={{ marginTop: 0 }}>Archive task {archiveTarget.taskId}</h3>\n            <p className=\"muted\">The task will leave the active register but remain stored with its audit history. You can restore it later.</p>\n            <label style={{ display: 'block' }}>Reason for archiving *\n              <textarea value={archiveReason} onChange={(e) => setArchiveReason(e.target.value)} minLength={3} maxLength={500} rows={3} style={{ width: '100%', marginTop: 6 }} placeholder=\"Explain why this task is being archived (3–500 characters).\" />\n            </label>\n            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>\n              <button type=\"button\" className=\"btn\" disabled={archiveBusy} onClick={() => { setArchiveTarget(null); setArchiveReason(''); }}>Cancel</button>\n              <button type=\"button\" className=\"btn btn-primary\" disabled={archiveBusy || archiveReason.trim().length < 3} onClick={() => void submitArchive()}>{archiveBusy ? 'Archiving…' : 'Confirm archive'}</button>\n            </div>\n          </section>\n        )}\n\n        {/* Task table */}",
  "archive reason panel"
);

source = replaceOnce(
  source,
  "              {visibleRows.length === 0 ? (\n            <p className=\"muted\" style={{ padding: '24px 0', textAlign: 'center' }}>\n              {filter !== 'all' || workstreamFilter !== 'all'\n                ? 'No tasks match the current filters.'\n                : 'No tasks yet. Click + New task to create the first one.'}",
  "              {visibleRows.length === 0 ? (\n            <p className=\"muted\" style={{ padding: '24px 0', textAlign: 'center' }}>\n              {viewMode === 'archived' ? 'No archived tasks are available.' : filter !== 'all' || workstreamFilter !== 'all'\n                ? 'No tasks match the current filters.'\n                : 'No tasks yet. Click + New task to create the first one.'}",
  "empty state text"
);

source = replaceOnce(
  source,
  "                           {isEditing ? (\n                            <>\n                               <button className=\"btn\" onClick={() => void saveEdit(x._id)} style={{ marginRight: 6 }}>",
  "                           {isEditing ? (\n                            <>\n                               <button className=\"btn\" onClick={() => void saveEdit(x._id)} style={{ marginRight: 6 }}>",
  "edit action anchor check"
);

// Replace the non-edit action block. Keep quick-complete/edit for active tasks; archived tasks get Restore only.
source = replaceOnce(
  source,
  "                          ) : (\n                            <>\n                              {x.status !== 'Completed' && x.status !== 'Cancelled' && (\n                                <button\n                                  className=\"btn\"\n                                  onClick={() => void quickStatus(x, 'Completed')}\n                                  title=\"Mark complete\"\n                                  style={{ marginRight: 6 }}\n                                >\n                                  ✓\n                                </button>\n                              )}\n                              <button className=\"btn\" onClick={() => startEdit(x)}>\n                                Edit\n                              </button>\n                            </>\n                          )}",
  "                          ) : viewMode === 'archived' ? (\n                            <button className=\"btn\" disabled={archiveBusy} onClick={() => void restoreTask(x)}>Restore</button>\n                          ) : (\n                            <>\n                              {x.status !== 'Completed' && x.status !== 'Cancelled' && (\n                                <button\n                                  className=\"btn\"\n                                  onClick={() => void quickStatus(x, 'Completed')}\n                                  title=\"Mark complete\"\n                                  style={{ marginRight: 6 }}\n                                >\n                                  ✓\n                                </button>\n                              )}\n                              <button className=\"btn\" onClick={() => startEdit(x)} style={{ marginRight: 6 }}>Edit</button>\n                              {canManageArchive && <button className=\"btn\" onClick={() => { setArchiveTarget(x); setArchiveReason(''); setError(''); }}>Archive</button>}\n                            </>\n                          )}",
  "task row lifecycle actions"
);

// Show archive metadata in the task cell for the archived register.
source = replaceOnce(
  source,
  "                           <div style={{ ...mono, color: '#6b7280', fontSize: 12 }}>{x.taskId}</div>",
  "                           <div style={{ ...mono, color: '#6b7280', fontSize: 12 }}>{x.taskId}</div>\n                           {viewMode === 'archived' && <div style={{ color: '#6b7280', fontSize: 12, marginTop: 4 }}>Archived {x.archivedAt ? new Date(x.archivedAt).toLocaleString() : '—'}{x.archiveReason ? ` · ${x.archiveReason}` : ''}</div>}",
  "archived task metadata display"
);

// Editing an archived task is intentionally disabled; active task editor remains untouched.
source = replaceOnce(
  source,
  "        {editing && (",
  "        {viewMode === 'active' && editing && (",
  "hide active editor in archive view"
);

const backupDir = "backups/Stage4YB1O_" + new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 15);
fs.mkdirSync(backupDir + "/apps/web/src/app/(app)/tasks", { recursive: true });
fs.copyFileSync(path, backupDir + "/apps/web/src/app/(app)/tasks/page.tsx");
fs.writeFileSync(path, source.replace(/\n/g, originalEol), "utf8");
console.log("[PASS] Tasks page patched. Backup: " + backupDir + "/apps/web/src/app/(app)/tasks/page.tsx");
console.log("[PASS] Active task register preserved; archived view, reason capture, restore and role-aware controls added.");
'@

    Write-Host "`n--- Applying guarded source patch ---" -ForegroundColor Yellow
    $NodePatch | node
    if ($LASTEXITCODE -ne 0) { throw "Guarded source patch failed. Review preflight output; source is not written unless all anchors pass." }

    Write-Host "`n========== WEB PRODUCTION BUILD ==========" -ForegroundColor Cyan
    npm --prefix apps/web run build
    if ($LASTEXITCODE -ne 0) { throw "Web production build failed. Preserve the backup and inspect the first TypeScript/build error." }

    Write-Host "`n========== GIT DIFF CHECK ==========" -ForegroundColor Cyan
    git diff --check
    if ($LASTEXITCODE -ne 0) { throw "git diff --check failed." }

    Write-Host "`n========== STAGE4YB1O VERIFICATION ==========" -ForegroundColor Cyan
    $Check = Get-Content -Raw -LiteralPath $Page
    foreach ($Token in @('/tasks/archived', '/archive', '/restore', 'Confirm archive', 'Archived {x.archivedAt', 'canManageArchive')) {
        if (-not $Check.Contains($Token)) { throw "Post-patch verification missing: $Token" }
    }
    Write-Host "[PASS] Archive/restore UI markers verified." -ForegroundColor Green
    Write-Host "`nSTAGE4YB1O PASSED: frontend patch, web production build, and diff check." -ForegroundColor Green
    Write-Host "Report: $Report" -ForegroundColor Cyan
}
catch {
    Write-Host "`nSTAGE4YB1O STOPPED: $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally {
    Stop-Transcript | Out-Null
}

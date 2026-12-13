[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$Stage = "Stage4BE-11F5-H4"
$RepoRoot = (Get-Location).Path
$Timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$BackupRoot = Join-Path $RepoRoot "backups\$($Stage)_$Timestamp"
$ReportRoot = Join-Path $RepoRoot "reports"
$ScriptRoot = Join-Path $RepoRoot "scripts"
$AuditPath = Join-Path $ScriptRoot "phase133-field-inspections-corrective-actions-tenant-audit.js"
$TestPath = Join-Path $ScriptRoot "phase133-field-inspections-corrective-actions-tenant-audit-contract-tests.js"
$ReportPath = Join-Path $ReportRoot "$($Stage)_$Timestamp.txt"
$TranscriptStarted = $false

$AuditSource = @'
#!/usr/bin/env node
'use strict';

/**
 * Phase 133: offline, export-only tenant ownership audit for field inspections
 * and corrective actions. No MongoDB connection and no writes.
 *
 * Usage:
 * node scripts/phase133-field-inspections-corrective-actions-tenant-audit.js <export.json> <approval-manifest.json>
 *
 * Export shape:
 * { "fieldInspections": [...], "correctiveActions": [...] }
 *
 * Approval shape:
 * { "schemaVersion": 1, "approvals": [
 *   { "recordType":"fieldInspection|correctiveAction", "recordId":"...",
 *     "organizationId":"24-hex", "approvedBy":"...", "evidenceRef":"..." }
 * ] }
 */
const fs = require('node:fs');
const crypto = require('node:crypto');

function norm(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object' && value.toString) return String(value.toString()).trim();
  return String(value).trim();
}
function validObjectId(value) { return /^[a-fA-F0-9]{24}$/.test(norm(value)); }
function idOf(row) { return norm(row && row._id); }
function orgOf(row) { return norm(row && row.organizationId); }
function sha256(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value, null, 2) + '\n').digest('hex');
}
function requireShape(data, manifest) {
  if (!data || !Array.isArray(data.fieldInspections) || !Array.isArray(data.correctiveActions)) {
    throw new Error('Export must contain fieldInspections and correctiveActions arrays');
  }
  if (!manifest || manifest.schemaVersion !== 1 || !Array.isArray(manifest.approvals)) {
    throw new Error('Approval manifest must have schemaVersion: 1 and an approvals array');
  }
  for (const [type, rows] of [['fieldInspection', data.fieldInspections], ['correctiveAction', data.correctiveActions]]) {
    for (const [index, row] of rows.entries()) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw new Error(`${type} row ${index} must be an object`);
      }
    }
  }
}
function duplicateIds(rows, recordType, findings) {
  const seen = new Set();
  for (const [index, row] of rows.entries()) {
    const id = idOf(row);
    if (!id) findings.push({ severity: 'BLOCKER', code: 'MISSING_RECORD_ID', recordType, index });
    else if (seen.has(id)) findings.push({ severity: 'BLOCKER', code: 'DUPLICATE_RECORD_ID', recordType, recordId: id });
    seen.add(id);
  }
}
function buildReport(data, manifest) {
  requireShape(data, manifest);
  const inspections = data.fieldInspections;
  const actions = data.correctiveActions;
  const findings = [];
  duplicateIds(inspections, 'fieldInspection', findings);
  duplicateIds(actions, 'correctiveAction', findings);

  const rowsByType = {
    fieldInspection: inspections,
    correctiveAction: actions
  };
  const rowMaps = {};
  for (const [type, rows] of Object.entries(rowsByType)) {
    rowMaps[type] = new Map();
    for (const row of rows) {
      const id = idOf(row);
      if (id && !rowMaps[type].has(id)) rowMaps[type].set(id, row);
    }
  }

  const approvalMap = new Map();
  for (const [index, approval] of manifest.approvals.entries()) {
    const type = norm(approval && approval.recordType);
    const recordId = norm(approval && approval.recordId);
    const key = `${type}::${recordId}`;
    if (!['fieldInspection', 'correctiveAction'].includes(type) || !recordId) {
      findings.push({ severity: 'BLOCKER', code: 'INVALID_APPROVAL_RECORD_TYPE_OR_ID', index, recordType: type, recordId });
      continue;
    }
    if (approvalMap.has(key)) {
      findings.push({ severity: 'BLOCKER', code: 'DUPLICATE_APPROVAL', recordType: type, recordId });
      continue;
    }
    approvalMap.set(key, approval);
    if (!rowMaps[type].has(recordId)) {
      findings.push({ severity: 'BLOCKER', code: 'APPROVAL_RECORD_NOT_IN_EXPORT', recordType: type, recordId });
      continue;
    }
    if (!validObjectId(approval.organizationId) ||
        !norm(approval.approvedBy) || !norm(approval.evidenceRef)) {
      findings.push({ severity: 'BLOCKER', code: 'INVALID_OR_INCOMPLETE_APPROVAL', recordType: type, recordId });
    }
  }

  const proposedChanges = [];
  const existingByType = {};
  const unresolvedByType = {};
  const proposedOrgByRecord = new Map();

  for (const [type, rows] of Object.entries(rowsByType)) {
    existingByType[type] = 0;
    unresolvedByType[type] = 0;
    for (const row of rows) {
      const recordId = idOf(row);
      if (!recordId) continue;
      const currentOrg = orgOf(row);
      const approval = approvalMap.get(`${type}::${recordId}`);
      const approvalOrg = approval && validObjectId(approval.organizationId)
        ? norm(approval.organizationId).toLowerCase() : '';

      if (currentOrg) {
        if (!validObjectId(currentOrg)) {
          findings.push({ severity: 'BLOCKER', code: 'MALFORMED_EXISTING_ORGANIZATION_ID', recordType: type, recordId });
          unresolvedByType[type]++;
          continue;
        }
        existingByType[type]++;
        proposedOrgByRecord.set(`${type}::${recordId}`, currentOrg.toLowerCase());
        if (approvalOrg && approvalOrg !== currentOrg.toLowerCase()) {
          findings.push({ severity: 'BLOCKER', code: 'EXISTING_ORGANIZATION_CONFLICT', recordType: type, recordId,
            currentOrganizationId: currentOrg.toLowerCase(), approvedOrganizationId: approvalOrg });
        }
        continue;
      }

      if (!approval) {
        unresolvedByType[type]++;
        findings.push({ severity: 'BLOCKER', code: 'MISSING_EXPLICIT_OWNERSHIP_APPROVAL', recordType: type, recordId });
        continue;
      }
      if (!approvalOrg || !norm(approval.approvedBy) || !norm(approval.evidenceRef)) {
        unresolvedByType[type]++;
        continue;
      }
      proposedOrgByRecord.set(`${type}::${recordId}`, approvalOrg);
      proposedChanges.push({
        recordType: type,
        recordId,
        field: 'organizationId',
        from: null,
        to: approvalOrg,
        approvedBy: norm(approval.approvedBy),
        evidenceRef: norm(approval.evidenceRef),
        action: 'PROPOSE_BACKFILL_ONLY'
      });
    }
  }

  // sourceInspectionId is a string in the current schema. Match only exact string
  // equality to an exported inspection _id. Never infer a child's owner from its parent.
  let linkedActions = 0;
  let unresolvedLinks = 0;
  for (const action of actions) {
    const actionId = idOf(action);
    const sourceId = norm(action.sourceInspectionId);
    if (!sourceId) continue;
    const parent = rowMaps.fieldInspection.get(sourceId);
    if (!parent) {
      unresolvedLinks++;
      findings.push({ severity: 'REVIEW', code: 'SOURCE_INSPECTION_NOT_IN_EXPORT_OR_NOT_EXACT_ID_MATCH',
        recordType: 'correctiveAction', recordId: actionId, sourceInspectionId: sourceId });
      continue;
    }
    linkedActions++;
    const parentOrg = proposedOrgByRecord.get(`fieldInspection::${sourceId}`) || '';
    const actionOrg = proposedOrgByRecord.get(`correctiveAction::${actionId}`) || '';
    if (!parentOrg || !actionOrg) {
      findings.push({ severity: 'BLOCKER', code: 'LINKED_RECORD_OWNERSHIP_UNRESOLVED',
        recordType: 'correctiveAction', recordId: actionId, sourceInspectionId: sourceId });
    } else if (parentOrg !== actionOrg) {
      findings.push({ severity: 'BLOCKER', code: 'LINKED_RECORD_ORGANIZATION_MISMATCH',
        recordType: 'correctiveAction', recordId: actionId, sourceInspectionId: sourceId,
        inspectionOrganizationId: parentOrg, actionOrganizationId: actionOrg });
    }
  }

  const exportedKeys = new Set([
    ...inspections.map(r => `fieldInspection::${idOf(r)}`),
    ...actions.map(r => `correctiveAction::${idOf(r)}`)
  ]);
  for (const key of approvalMap.keys()) {
    if (!exportedKeys.has(key)) findings.push({ severity: 'BLOCKER', code: 'APPROVAL_NOT_IN_EXPORT', key });
  }

  const blockers = findings.filter(f => f.severity === 'BLOCKER');
  const reviewItems = findings.filter(f => f.severity === 'REVIEW');
  const rollbackEntries = proposedChanges.map(change => ({
    recordType: change.recordType,
    recordId: change.recordId,
    field: 'organizationId',
    restoreValue: null,
    appliedValue: change.to
  }));
  return {
    phase: 133,
    title: 'Field Inspections & Corrective Actions Tenant Reconciliation Preflight',
    generatedAt: new Date().toISOString(),
    mode: 'OFFLINE_EXPORT_ONLY_DRY_RUN',
    databaseConnectionAttempted: false,
    mutationsPerformed: false,
    migrationApproved: false,
    summary: {
      fieldInspections: inspections.length,
      correctiveActions: actions.length,
      totalRecords: inspections.length + actions.length,
      approvals: manifest.approvals.length,
      existingValidOrganizationIds: existingByType,
      unresolvedRecords: unresolvedByType,
      proposedBackfills: proposedChanges.length,
      linkedCorrectiveActions: linkedActions,
      unresolvedSourceLinks: unresolvedLinks,
      blockers: blockers.length,
      reviewItems: reviewItems.length
    },
    proposedChanges,
    findings,
    rollbackManifest: {
      schemaVersion: 1,
      description: 'Offline proposal only. These entries are not executable instructions; use only after a separately approved migration plan.',
      entries: rollbackEntries
    },
    integrity: {
      exportSha256: sha256(data),
      approvalManifestSha256: sha256(manifest)
    },
    releaseGate: {
      rehearsalRequired: true,
      mayApplyMigration: false,
      mayTargetProduction: false,
      requiresIndependentOwnershipReview: true,
      conditions: [
        'Resolve every blocker and review every unresolved source relationship.',
        'Verify approval evidence with the relevant organization owner.',
        'Obtain a protected database export and verify backup restoration.',
        'Rehearse on a disposable non-production database copy.',
        'Create a separate migration execution plan with conditional updates and post-write verification.'
      ]
    },
    warnings: [
      'A valid existing organizationId is reported as present, not independently proven to be correct.',
      'Creator email, assignedTo, global role, location and free-text metadata are never ownership evidence.',
      'A corrective action never inherits organization ownership automatically from sourceInspectionId.',
      'sourceInspectionId is stored as a string; only exact string-to-exported-_id matches are considered.',
      'This phase does not connect to MongoDB, read environment files, or change records.'
    ]
  };
}

function main(argv) {
  if (argv.length !== 2 || argv.includes('--help')) {
    console.error('Usage: node scripts/phase133-field-inspections-corrective-actions-tenant-audit.js <export.json> <approval-manifest.json>');
    process.exitCode = 2;
    return;
  }
  try {
    const data = JSON.parse(fs.readFileSync(argv[0], 'utf8'));
    const manifest = JSON.parse(fs.readFileSync(argv[1], 'utf8'));
    const report = buildReport(data, manifest);
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    if (report.summary.blockers || report.summary.reviewItems) process.exitCode = 3;
  } catch (error) {
    console.error(`Phase 133 audit failed: ${error.message}`);
    process.exitCode = 1;
  }
}
if (require.main === module) main(process.argv.slice(2));
module.exports = { buildReport, validObjectId };
'@

$TestSource = @'
#!/usr/bin/env node
'use strict';
const { buildReport } = require('./phase133-field-inspections-corrective-actions-tenant-audit');
let passed = 0;
let failed = 0;
function test(name, fn) {
  try { if (!fn()) throw new Error('assertion returned false'); passed++; console.log(`PASS ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}: ${error.message}`); }
}
const orgA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const orgB = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const inspectionId = '111111111111111111111111';
const actionId = '222222222222222222222222';
const base = {
  fieldInspections: [{ _id: inspectionId, title: 'Fence inspection' }],
  correctiveActions: [{ _id: actionId, title: 'Repair fence', sourceInspectionId: inspectionId }]
};
const approval = (recordType, recordId, organizationId = orgA) => ({
  recordType, recordId, organizationId, approvedBy: 'owner@example.test', evidenceRef: 'minutes:2026-12-01'
});

let report = buildReport(base, { schemaVersion: 1, approvals: [
  approval('fieldInspection', inspectionId), approval('correctiveAction', actionId)
]});
test('offline-only and never mutates', () => report.databaseConnectionAttempted === false && report.mutationsPerformed === false);
test('explicit approval proposes both records', () => report.summary.proposedBackfills === 2);
test('linked corrective action is checked', () => report.summary.linkedCorrectiveActions === 1 && report.summary.blockers === 0);
test('rollback manifest mirrors proposals', () => report.rollbackManifest.entries.length === 2);

report = buildReport(base, { schemaVersion: 1, approvals: [approval('fieldInspection', inspectionId)] });
test('unapproved corrective action is not auto-assigned from parent', () =>
  report.summary.proposedBackfills === 1 &&
  report.findings.some(f => f.code === 'MISSING_EXPLICIT_OWNERSHIP_APPROVAL') &&
  report.findings.some(f => f.code === 'LINKED_RECORD_OWNERSHIP_UNRESOLVED'));

report = buildReport(base, { schemaVersion: 1, approvals: [
  approval('fieldInspection', inspectionId, orgA), approval('correctiveAction', actionId, orgB)
]});
test('cross-organization linked records are blocked', () =>
  report.findings.some(f => f.code === 'LINKED_RECORD_ORGANIZATION_MISMATCH'));

const alreadyOwned = {
  fieldInspections: [{ _id: inspectionId, organizationId: orgA }],
  correctiveActions: [{ _id: actionId, organizationId: orgA, sourceInspectionId: inspectionId }]
};
report = buildReport(alreadyOwned, { schemaVersion: 1, approvals: [] });
test('valid existing organization IDs are not rewritten', () => report.summary.proposedBackfills === 0 && report.summary.blockers === 0);

const conflict = {
  fieldInspections: [{ _id: inspectionId, organizationId: orgA }],
  correctiveActions: []
};
report = buildReport(conflict, { schemaVersion: 1, approvals: [approval('fieldInspection', inspectionId, orgB)] });
test('approval conflicting with existing organization is blocked', () =>
  report.findings.some(f => f.code === 'EXISTING_ORGANIZATION_CONFLICT'));

const malformed = {
  fieldInspections: [{ _id: inspectionId, organizationId: 'not-an-object-id' }],
  correctiveActions: []
};
report = buildReport(malformed, { schemaVersion: 1, approvals: [] });
test('malformed existing organization ID is blocked', () =>
  report.findings.some(f => f.code === 'MALFORMED_EXISTING_ORGANIZATION_ID'));

report = buildReport({ fieldInspections: [{ _id: inspectionId }, { _id: inspectionId }], correctiveActions: [] },
  { schemaVersion: 1, approvals: [] });
test('duplicate record identifiers are blocked', () =>
  report.findings.some(f => f.code === 'DUPLICATE_RECORD_ID'));

report = buildReport(base, { schemaVersion: 1, approvals: [approval('fieldInspection', '999999999999999999999999')] });
test('approval for absent export record is blocked', () =>
  report.findings.some(f => f.code === 'APPROVAL_RECORD_NOT_IN_EXPORT'));

report = buildReport({
  fieldInspections: [{ _id: inspectionId }],
  correctiveActions: [{ _id: actionId, sourceInspectionId: 'legacy-inspection-code' }]
}, { schemaVersion: 1, approvals: [approval('fieldInspection', inspectionId), approval('correctiveAction', actionId)] });
test('non-exact source inspection references are review items, not inferred matches', () =>
  report.summary.reviewItems === 1 && report.summary.linkedCorrectiveActions === 0);

let rejected = false;
try { buildReport({}, { schemaVersion: 1, approvals: [] }); } catch (_) { rejected = true; }
test('malformed export shape is rejected', () => rejected);

console.log(`\nPhase 133 contract tests: ${passed} passed, ${failed} failed.`);
if (failed) process.exitCode = 1;
'@

try {
    if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot "apps\api\package.json"))) {
        throw "Run this script from the ForestOS repository root."
    }
    New-Item -ItemType Directory -Force -Path $ScriptRoot, $ReportRoot, $BackupRoot | Out-Null
    Start-Transcript -LiteralPath $ReportPath -Force | Out-Null
    $TranscriptStarted = $true

    Write-Host "`n========== $Stage : OFFLINE RECONCILIATION FRAMEWORK ==========" -ForegroundColor Cyan
    Write-Host "Repository: $RepoRoot"
    Write-Host "[SAFETY] No database access, environment-file reads, production source edits, migration writes, staging or commits."

    foreach ($target in @($AuditPath, $TestPath)) {
        if (Test-Path -LiteralPath $target) {
            $relative = [IO.Path]::GetRelativePath($RepoRoot, $target)
            $backup = Join-Path $BackupRoot $relative
            New-Item -ItemType Directory -Force -Path (Split-Path $backup -Parent) | Out-Null
            Copy-Item -LiteralPath $target -Destination $backup
            $sourceHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
            $backupHash = (Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash
            if ($sourceHash -ne $backupHash) { throw "Backup verification failed for $relative" }
            Write-Host "[BACKUP VERIFIED] $relative"
        }
    }

    Set-Content -LiteralPath $AuditPath -Value $AuditSource -Encoding UTF8
    Set-Content -LiteralPath $TestPath -Value $TestSource -Encoding UTF8
    Write-Host "[CREATED] scripts\phase133-field-inspections-corrective-actions-tenant-audit.js"
    Write-Host "[CREATED] scripts\phase133-field-inspections-corrective-actions-tenant-audit-contract-tests.js"

    Write-Host "`n--- Contract tests ---" -ForegroundColor Yellow
    Push-Location $RepoRoot
    try {
        & node $TestPath
        if ($LASTEXITCODE -ne 0) { throw "Phase 133 contract tests failed with exit code $LASTEXITCODE" }
    }
    finally { Pop-Location }

    Write-Host "`n--- Syntax checks ---" -ForegroundColor Yellow
    & node --check $AuditPath
    if ($LASTEXITCODE -ne 0) { throw "Audit script syntax check failed." }
    & node --check $TestPath
    if ($LASTEXITCODE -ne 0) { throw "Contract test syntax check failed." }

    Write-Host "`n--- Git whitespace check ---" -ForegroundColor Yellow
    & git diff --check -- $AuditPath $TestPath
    if ($LASTEXITCODE -ne 0) { throw "Git whitespace check failed." }

    Write-Host "`n--- Targeted Git status ---" -ForegroundColor Yellow
    & git status --short -- $AuditPath $TestPath
    Write-Host "`n========== $Stage COMPLETE ==========" -ForegroundColor Green
    Write-Host "Contract tests: PASSED"
    Write-Host "Database connection: NOT ATTEMPTED"
    Write-Host "Migration writes: NOT PERFORMED"
    Write-Host "Backup directory: $BackupRoot"
    Write-Host "Report path: $ReportPath"
}
catch {
    Write-Host "`n[$Stage STOPPED] $($_.Exception.Message)" -ForegroundColor Red
    throw
}
finally {
    if ($TranscriptStarted) { Stop-Transcript | Out-Null }
}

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

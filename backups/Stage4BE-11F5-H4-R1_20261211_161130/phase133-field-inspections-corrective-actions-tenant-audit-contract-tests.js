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

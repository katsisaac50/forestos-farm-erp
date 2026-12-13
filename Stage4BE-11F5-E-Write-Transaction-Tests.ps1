# Stage4BE-11F5-E - tenant write and transaction tests
$ErrorActionPreference = "Stop"
$Root = (Get-Location).Path
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$ReportDir = Join-Path $Root "reports"
$BackupRoot = Join-Path $Root "backups\Stage4BE-11F5-E_$Stamp"
New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null
$Report = Join-Path $ReportDir "ForestOS_Stage4BE-11F5-E_$Stamp.txt"
Start-Transcript -Path $Report -Force | Out-Null

$FieldSpec = "apps\api\src\field-inspections\field-inspections.service.spec.ts"
$ActionSpec = "apps\api\src\corrective-actions\corrective-actions.service.spec.ts"
$Targets = @($FieldSpec, $ActionSpec)
try {
  Write-Host "========== STAGE4BE-11F5-E: TENANT WRITE / TRANSACTION TESTS ==========" -ForegroundColor Cyan
  if (!(Test-Path "apps\api\package.json")) { throw "Run from ForestOS repository root." }
  foreach ($f in $Targets) {
    if (!(Test-Path -LiteralPath $f)) { throw "Required focused test file missing: $f" }
  }
  $fieldText = Get-Content -LiteralPath $FieldSpec -Raw
  $actionText = Get-Content -LiteralPath $ActionSpec -Raw
  if ($fieldText -match "STAGE4BE_11F5_E_FIELD_WRITE_TESTS") { throw "Field write tests already appended; refusing duplicate patch." }
  if ($actionText -match "STAGE4BE_11F5_E_ACTION_WRITE_TESTS") { throw "Corrective action write tests already appended; refusing duplicate patch." }
  foreach ($f in $Targets) {
    $dest = Join-Path $BackupRoot $f
    New-Item -ItemType Directory -Force -Path (Split-Path $dest -Parent) | Out-Null
    Copy-Item -LiteralPath $f -Destination $dest
  }
  Write-Host "[PASS] Backups created: $BackupRoot" -ForegroundColor Green

  $fieldAppend = @'

// STAGE4BE_11F5_E_FIELD_WRITE_TESTS
describe('FieldInspectionsService tenant write and audit transaction', () => {
  const session: any = { id: 'field-session' };
  const saved = { _id: '64b000000000000000000099', title: 'Block inspection' };
  const audit: any = { recordForTenant: jest.fn().mockResolvedValue(undefined) };
  const uow: any = { run: jest.fn(async (work: any) => work(session)) };
  const model: any = { create: jest.fn().mockResolvedValue([saved]) };
  const context: any = { organizationId: '64b000000000000000000001', userId: '64b000000000000000000010', roles: ['manager'] };
  const user = { email: 'manager@example.test' };
  let service: FieldInspectionsService;
  beforeEach(() => {
    jest.clearAllMocks();
    model.create.mockResolvedValue([saved]);
    audit.recordForTenant.mockResolvedValue(undefined);
    uow.run.mockImplementation(async (work: any) => work(session));
    service = new FieldInspectionsService(model, audit, uow);
  });

  it('stamps trusted organisation and creator on a new inspection and audits in the same session', async () => {
    const dto: any = {
      title: ' Block inspection ', activityType: 'eucalyptus', inspectionType: 'routine',
      assignedTo: 'worker@example.test', locationLabel: 'North block',
      latitude: 0.4, longitude: 32.5, organizationId: '64b000000000000000000099',
      createdBy: 'attacker-controlled',
    };
    await service.create(dto, user, context);
    expect(model.create).toHaveBeenCalledTimes(1);
    const [documents, options] = model.create.mock.calls[0];
    expect(Array.isArray(documents)).toBe(true);
    expect(documents[0]).toMatchObject({
      organizationId: context.organizationId,
      createdBy: context.userId,
      title: 'Block inspection',
      assignedTo: 'worker@example.test',
      status: 'open',
    });
    expect(documents[0].organizationId).not.toBe(dto.organizationId);
    expect(documents[0].createdBy).not.toBe(dto.createdBy);
    expect(options.session).toBe(session);
    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: context.organizationId, actorEmail: user.email }),
      'created', 'field_inspection', saved._id,
      expect.any(String), expect.objectContaining({ organizationId: context.organizationId }), session,
    );
  });
});
'@

  $actionAppend = @'

// STAGE4BE_11F5_E_ACTION_WRITE_TESTS
describe('CorrectiveActionsService tenant writes and transaction boundaries', () => {
  const session: any = { id: 'action-session' };
  const saved = { _id: '64b000000000000000000099', title: 'Fence repair', sourceInspectionId: '64b000000000000000000088' };
  const audit: any = { recordForTenant: jest.fn().mockResolvedValue(undefined) };
  const uow: any = { run: jest.fn(async (work: any) => work(session)) };
  const model: any = { create: jest.fn().mockResolvedValue([saved]), findOne: jest.fn() };
  const inspections: any = { findOne: jest.fn() };
  const context: any = { organizationId: '64b000000000000000000001', userId: '64b000000000000000000010', roles: ['manager'] };
  const user = { email: 'manager@example.test' };
  let service: CorrectiveActionsService;
  beforeEach(() => {
    jest.clearAllMocks();
    model.create.mockResolvedValue([saved]);
    audit.recordForTenant.mockResolvedValue(undefined);
    uow.run.mockImplementation(async (work: any) => work(session));
    service = new CorrectiveActionsService(model, inspections, audit, uow);
  });

  it('stamps trusted organisation and creator on a direct corrective action and audits atomically', async () => {
    const dto: any = {
      title: ' Fence repair ', description: ' Repair north fence ', priority: 'high',
      assignedTo: 'worker@example.test', dueAt: '2026-12-20T00:00:00.000Z',
      organizationId: '64b000000000000000000099', createdBy: 'attacker-controlled',
    };
    await service.create(dto, user, context);
    const [documents, options] = model.create.mock.calls[0];
    expect(documents[0]).toMatchObject({
      organizationId: context.organizationId, createdBy: context.userId,
      title: 'Fence repair', description: 'Repair north fence',
      assignedTo: 'worker@example.test', status: 'open',
    });
    expect(documents[0].organizationId).not.toBe(dto.organizationId);
    expect(documents[0].createdBy).not.toBe(dto.createdBy);
    expect(options.session).toBe(session);
    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: context.organizationId, actorEmail: user.email }),
      'created', 'corrective_action', saved._id,
      expect.any(String), expect.objectContaining({ organizationId: context.organizationId }), session,
    );
  });

  it('scopes unresolved duplicate detection to the active organisation and shares the transaction session', async () => {
    const inspection = {
      _id: '64b000000000000000000088', title: 'Inspection 88', status: 'submitted',
      assignedTo: user.email, findings: 'Loose fence', correctiveAction: 'Repair fence',
      blockCode: 'B-01', locationLabel: 'North block',
    };
    const sourceQuery: any = { session: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(inspection) };
    const duplicateQuery: any = { session: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(null) };
    inspections.findOne.mockReturnValue(sourceQuery);
    model.findOne.mockReturnValue(duplicateQuery);
    model.create.mockResolvedValue([saved]);

    await service.createFromInspection(
      inspection._id,
      { priority: 'high', assignedTo: 'worker@example.test', dueAt: '2026-12-20T00:00:00.000Z' } as any,
      user, context,
    );

    expect(inspections.findOne).toHaveBeenCalledWith(expect.objectContaining({
      _id: inspection._id, organizationId: context.organizationId,
    }));
    expect(sourceQuery.session).toHaveBeenCalledWith(session);
    expect(model.findOne).toHaveBeenCalledWith(expect.objectContaining({
      sourceInspectionId: inspection._id, organizationId: context.organizationId,
      status: { $ne: 'closed' },
    }));
    expect(duplicateQuery.session).toHaveBeenCalledWith(session);
    const [documents, options] = model.create.mock.calls[0];
    expect(documents[0]).toMatchObject({
      organizationId: context.organizationId, createdBy: context.userId,
      sourceInspectionId: inspection._id, status: 'open',
    });
    expect(options.session).toBe(session);
    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: context.organizationId, actorEmail: user.email }),
      'created', 'corrective_action', saved._id,
      expect.any(String), expect.objectContaining({ organizationId: context.organizationId, sourceInspectionId: inspection._id }), session,
    );
  });

  it('returns not found for an update ID outside the active organisation', async () => {
    const scopedQuery: any = { session: jest.fn().mockResolvedValue(null) };
    model.findOne.mockReturnValue(scopedQuery);
    await expect(service.update(
      '64b000000000000000000099', { status: 'in_progress' } as any, user, context,
    )).rejects.toBeInstanceOf(NotFoundException);
    expect(model.findOne).toHaveBeenCalledWith(expect.objectContaining({
      _id: '64b000000000000000000099', organizationId: context.organizationId,
    }));
    expect(model.findById).toBeUndefined();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });
});
'@

  Add-Content -LiteralPath $FieldSpec -Value $fieldAppend -Encoding UTF8
  Write-Host "[UPDATED] $FieldSpec"
  Add-Content -LiteralPath $ActionSpec -Value $actionAppend -Encoding UTF8
  Write-Host "[UPDATED] $ActionSpec"

  Write-Host "`n========== RUN FOCUSED SERVICE TESTS ==========" -ForegroundColor Cyan
  npm --prefix apps/api test -- --runInBand --runTestsByPath `
    src/field-inspections/field-inspections.service.spec.ts `
    src/corrective-actions/corrective-actions.service.spec.ts
  if ($LASTEXITCODE -ne 0) { throw "Focused service tests failed. Preserve report; diagnose only evidenced failures." }
  Write-Host "`n[PASS] Focused tenant write and transaction tests passed." -ForegroundColor Green
}
catch {
  Write-Host "`n[FAIL] $($_.Exception.Message)" -ForegroundColor Red
  throw
}
finally { Stop-Transcript | Out-Null }
Write-Host "`nReport: $Report"

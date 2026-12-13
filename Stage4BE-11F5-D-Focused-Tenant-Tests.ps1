# Stage4BE-11F5-D - Focused tenant isolation regression tests
$ErrorActionPreference = "Stop"
$Root = (Get-Location).Path
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$ReportDir = Join-Path $Root "reports"
$BackupRoot = Join-Path $Root "backups\Stage4BE-11F5-D_$Stamp"
New-Item -ItemType Directory -Force -Path $ReportDir | Out-Null
$Report = Join-Path $ReportDir "ForestOS_Stage4BE-11F5-D_$Stamp.txt"
Start-Transcript -Path $Report -Force | Out-Null
$Targets = @(
 "apps\api\src\field-inspections\field-inspections.controller.spec.ts",
 "apps\api\src\field-inspections\field-inspections.service.spec.ts",
 "apps\api\src\corrective-actions\corrective-actions.controller.spec.ts",
 "apps\api\src\corrective-actions\corrective-actions.service.spec.ts"
)
try {
 Write-Host "========== STAGE4BE-11F5-D: FOCUSED TENANT TESTS ==========" -ForegroundColor Cyan
 if (!(Test-Path "apps\api\package.json")) { throw "Run from ForestOS repository root." }
 foreach($f in $Targets) { if(Test-Path $f) { throw "Test file already exists; preserve it and inspect manually: $f" } }
 foreach($f in $Targets) {
   $dest=Join-Path $BackupRoot $f
   New-Item -ItemType Directory -Force -Path (Split-Path $dest -Parent) | Out-Null
   # Record absence as a marker; no existing source/test file is overwritten.
   Set-Content -LiteralPath ($dest + ".absent-before") -Value "No file existed before Stage4BE-11F5-D." -Encoding UTF8
 }
 $specs = @{}
 $specs[$Targets[0]] = @'
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { FieldInspectionsController } from './field-inspections.controller';

describe('FieldInspectionsController tenant boundary', () => {
  const service: any = { list: jest.fn(), create: jest.fn(), submit: jest.fn(), review: jest.fn() };
  const access: any = { resolveContext: jest.fn() };
  let controller: FieldInspectionsController;
  const context = { organizationId: '64b000000000000000000001', userId: '64b000000000000000000010', roles: ['manager'] };
  const req = { user: { sub: context.userId, email: 'manager@example.test', roles: ['owner'] } };
  beforeEach(() => { jest.clearAllMocks(); access.resolveContext.mockResolvedValue(context); controller = new FieldInspectionsController(service, access); });

  it('fails closed when X-Organization-Id is missing', async () => {
    await expect(controller.list(req, undefined)).rejects.toBeInstanceOf(BadRequestException);
    expect(access.resolveContext).not.toHaveBeenCalled();
    expect(service.list).not.toHaveBeenCalled();
  });
  it('resolves membership before listing and passes trusted context', async () => {
    await controller.list(req, context.organizationId);
    expect(access.resolveContext).toHaveBeenCalledWith(context.userId, context.organizationId);
    expect(service.list).toHaveBeenCalledWith(context, req.user);
  });
  it('does not trust JWT owner role when membership role cannot review', async () => {
    access.resolveContext.mockResolvedValue({ ...context, roles: ['viewer'] });
    await expect(controller.review('64b000000000000000000099', { status: 'verified', reviewNote: 'checked' } as any, req, context.organizationId))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(service.review).not.toHaveBeenCalled();
  });
  it('does not allow a viewer to create an inspection', async () => {
    access.resolveContext.mockResolvedValue({ ...context, roles: ['viewer'] });
    await expect(controller.create({} as any, req, context.organizationId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.create).not.toHaveBeenCalled();
  });
});
'@
 $specs[$Targets[1]] = @'
import { FieldInspectionsService } from './field-inspections.service';
import { NotFoundException } from '@nestjs/common';

describe('FieldInspectionsService tenant scoping', () => {
  const session: any = {};
  const audit: any = { recordForTenant: jest.fn().mockResolvedValue(undefined) };
  const uow: any = { run: jest.fn(async (work: any) => work(session)) };
  const model: any = { find: jest.fn(), findOne: jest.fn() };
  const context: any = { organizationId: '64b000000000000000000001', userId: '64b000000000000000000010', roles: ['owner'] };
  const user = { email: 'owner@example.test', roles: ['viewer'] };
  let service: FieldInspectionsService;
  beforeEach(() => { jest.clearAllMocks(); service = new FieldInspectionsService(model, audit, uow); });

  it('scopes manager listing to the trusted organisation despite JWT role claims', async () => {
    const chain: any = { sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) };
    model.find.mockReturnValue(chain);
    await service.list(context, user);
    expect(model.find).toHaveBeenCalledWith(expect.objectContaining({ organizationId: context.organizationId }));
  });
  it('scopes worker listing by both organisation and assigned identity', async () => {
    const chain: any = { sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) };
    model.find.mockReturnValue(chain);
    await service.list({ ...context, roles: ['field_worker'] }, { email: 'worker@example.test', roles: ['owner'] });
    expect(model.find).toHaveBeenCalledWith(expect.objectContaining({ organizationId: context.organizationId, assignedTo: 'worker@example.test' }));
  });
  it('uses organisation-scoped findOne rather than findById for submit', async () => {
    const chain: any = { session: jest.fn().mockReturnThis() };
    model.findOne.mockReturnValue(chain);
    await expect(service.submit('64b000000000000000000099', {}, user, context)).rejects.toBeInstanceOf(NotFoundException);
    expect(model.findOne).toHaveBeenCalledWith(expect.objectContaining({ organizationId: context.organizationId, _id: '64b000000000000000000099' }));
    expect((model as any).findById).toBeUndefined();
  });
});
'@
 $specs[$Targets[2]] = @'
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CorrectiveActionsController } from './corrective-actions.controller';

describe('CorrectiveActionsController tenant boundary', () => {
  const service: any = { list: jest.fn(), analytics: jest.fn(), create: jest.fn(), createFromInspection: jest.fn(), update: jest.fn(), review: jest.fn() };
  const access: any = { resolveContext: jest.fn() };
  const context = { organizationId: '64b000000000000000000001', userId: '64b000000000000000000010', roles: ['manager'] };
  const req = { user: { sub: context.userId, email: 'manager@example.test', roles: ['owner'] } };
  let controller: CorrectiveActionsController;
  beforeEach(() => { jest.clearAllMocks(); access.resolveContext.mockResolvedValue(context); controller = new CorrectiveActionsController(service, access); });

  it('fails closed when organisation header is absent', async () => {
    await expect(controller.analytics(req, undefined)).rejects.toBeInstanceOf(BadRequestException);
    expect(access.resolveContext).not.toHaveBeenCalled();
    expect(service.analytics).not.toHaveBeenCalled();
  });
  it('resolves active membership before analytics', async () => {
    await controller.analytics(req, context.organizationId);
    expect(access.resolveContext).toHaveBeenCalledWith(context.userId, context.organizationId);
    expect(service.analytics).toHaveBeenCalledWith(req.user, context);
  });
  it('rejects review based on viewer membership even if JWT says owner', async () => {
    access.resolveContext.mockResolvedValue({ ...context, roles: ['viewer'] });
    await expect(controller.review('64b000000000000000000099', {} as any, req, context.organizationId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.review).not.toHaveBeenCalled();
  });
});
'@
 $specs[$Targets[3]] = @'
import { CorrectiveActionsService } from './corrective-actions.service';
import { NotFoundException } from '@nestjs/common';

describe('CorrectiveActionsService tenant scoping', () => {
  const session: any = {};
  const audit: any = { recordForTenant: jest.fn().mockResolvedValue(undefined) };
  const uow: any = { run: jest.fn(async (work: any) => work(session)) };
  const model: any = { find: jest.fn(), findOne: jest.fn() };
  const inspections: any = { findOne: jest.fn() };
  const manager = { email: 'manager@example.test', roles: ['viewer'] };
  const context: any = { organizationId: '64b000000000000000000001', userId: '64b000000000000000000010', roles: ['manager'] };
  let service: CorrectiveActionsService;
  beforeEach(() => { jest.clearAllMocks(); service = new CorrectiveActionsService(model, inspections, audit, uow); });

  it('scopes list query to trusted organisation', async () => {
    const chain: any = { sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) };
    model.find.mockReturnValue(chain);
    await service.list(manager, context);
    expect(model.find).toHaveBeenCalledWith(expect.objectContaining({ organizationId: context.organizationId }));
  });
  it('scopes analytics query to trusted organisation', async () => {
    const chain: any = { limit: jest.fn().mockResolvedValue([]) };
    model.find.mockReturnValue(chain);
    const result = await service.analytics(manager, context);
    expect(model.find).toHaveBeenCalledWith(expect.objectContaining({ organizationId: context.organizationId }));
    expect(result).toMatchObject({ total: 0, byStatus: { open: 0, in_progress: 0, submitted: 0, closed: 0 }, overdue: 0 });
  });
  it('does not find a source inspection outside the active organisation', async () => {
    const chain: any = { session: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(null) };
    inspections.findOne.mockReturnValue(chain);
    await expect(service.createFromInspection('64b000000000000000000099', { priority: 'high', assignedTo: 'worker@example.test', dueAt: '2026-12-20T00:00:00.000Z' }, manager, context))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(inspections.findOne).toHaveBeenCalledWith(expect.objectContaining({ organizationId: context.organizationId, _id: '64b000000000000000000099' }));
    expect(model.create).toBeUndefined();
  });
});
'@

 foreach($f in $Targets) {
   $content = $specs[$f]
   Set-Content -LiteralPath $f -Value $content -Encoding UTF8
   Write-Host "[CREATED] $f"
 }
 Write-Host "`n========== RUN FOCUSED TESTS ==========" -ForegroundColor Cyan
 npm --prefix apps/api test -- --runInBand --runTestsByPath `
   src/field-inspections/field-inspections.controller.spec.ts `
   src/field-inspections/field-inspections.service.spec.ts `
   src/corrective-actions/corrective-actions.controller.spec.ts `
   src/corrective-actions/corrective-actions.service.spec.ts
 if($LASTEXITCODE -ne 0){ throw "Focused tenant tests failed. Preserve report and fix only evidenced failures." }
 Write-Host "`n[PASS] Focused tenant tests passed." -ForegroundColor Green
}
catch {
 Write-Host "`n[FAIL] $($_.Exception.Message)" -ForegroundColor Red
 throw
}
finally { Stop-Transcript | Out-Null }
Write-Host "`nReport: $Report"

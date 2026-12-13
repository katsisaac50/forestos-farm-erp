$ErrorActionPreference = "Stop"

# ForestOS Stage4YB1N — Management Task Archive / Restore
# Run from the repository root:
# powershell -NoProfile -ExecutionPolicy Bypass -File ".\Stage4YB1N-Archive-Restore.ps1"
#
# This script is intentionally backup-first and anchor-checked. It stops rather
# than guessing if the supplied source structure differs from the expected files.

$RepoRoot = (Get-Location).Path
$ApiRoot = Join-Path $RepoRoot "apps\api"
$WebRoot = Join-Path $RepoRoot "apps\web"
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$BackupRoot = Join-Path $RepoRoot "backups\Stage4YB1N_$Stamp"
$ReportRoot = Join-Path $RepoRoot "reports"
New-Item -ItemType Directory -Force -Path $BackupRoot, $ReportRoot | Out-Null
$Report = Join-Path $ReportRoot "ForestOS_Stage4YB1N_$Stamp.txt"
Start-Transcript -Path $Report -Force | Out-Null

function Assert-Contains([string]$Content, [string]$Needle, [string]$Label) {
    if (-not $Content.Contains($Needle)) { throw "Preflight failed: expected anchor missing in $Label : $Needle" }
}
function Replace-Once([string]$Content, [string]$Old, [string]$New, [string]$Label) {
    $count = ([regex]::Matches($Content, [regex]::Escape($Old))).Count
    if ($count -ne 1) { throw "Expected exactly one replacement anchor in $Label; found $count. No further edits will be attempted." }
    return $Content.Replace($Old, $New)
}
function Save-Text([string]$Path, [string]$Content) {
    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Content, $encoding)
}
function Backup-File([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { throw "Required source file not found: $Path" }
    $relative = $Path.Substring($RepoRoot.Length).TrimStart('\')
    $destination = Join-Path $BackupRoot $relative
    New-Item -ItemType Directory -Force -Path (Split-Path $destination -Parent) | Out-Null
    Copy-Item -LiteralPath $Path -Destination $destination -Force
}

try {
    Write-Host "`n========== STAGE4YB1N: PREFLIGHT ==========" -ForegroundColor Cyan
    $files = @(
        (Join-Path $ApiRoot "src\tasks\tasks.schema.ts"),
        (Join-Path $ApiRoot "src\tasks\dto.ts"),
        (Join-Path $ApiRoot "src\tasks\tasks.service.ts"),
        (Join-Path $ApiRoot "src\tasks\tasks.controller.ts"),
        (Join-Path $ApiRoot "src\tasks\tasks.module.ts"),
        (Join-Path $ApiRoot "src\tasks\tasks.service.spec.ts")
    )
    foreach ($file in $files) {
        if (-not (Test-Path -LiteralPath $file)) { throw "Missing required file: $file" }
    }

    $schemaPath = $files[0]; $dtoPath = $files[1]; $servicePath = $files[2]
    $controllerPath = $files[3]; $modulePath = $files[4]; $specPath = $files[5]
    $schema = Get-Content -LiteralPath $schemaPath -Raw
    $dto = Get-Content -LiteralPath $dtoPath -Raw
    $service = Get-Content -LiteralPath $servicePath -Raw
    $controller = Get-Content -LiteralPath $controllerPath -Raw
    $module = Get-Content -LiteralPath $modulePath -Raw
    $spec = Get-Content -LiteralPath $specPath -Raw

    Assert-Contains $schema "export class ManagementTask" "tasks.schema.ts"
    Assert-Contains $schema "collection: 'managementtasks'" "tasks.schema.ts"
    Assert-Contains $dto "export class UpdateTaskDto" "dto.ts"
    Assert-Contains $service "export class TasksService" "tasks.service.ts"
    Assert-Contains $service "private readonly workers: Model<FarmWorker>" "tasks.service.ts"
    Assert-Contains $controller "@Controller('tasks')" "tasks.controller.ts"
    Assert-Contains $module "OrganizationsModule" "tasks.module.ts"
    Assert-Contains $spec "service = new TasksService(tasks, sequences, workers);" "tasks.service.spec.ts"
    Assert-Contains $spec "beforeEach(async () => {" "tasks.service.spec.ts"

    if ($schema.Contains("isArchived") -or $service.Contains("archiveTask(") -or $controller.Contains(":id/archive")) {
        throw "Archive/restore implementation markers already exist. Stop and inspect current source; this script will not layer duplicate changes."
    }

    Write-Host "Preflight passed. Creating backups..." -ForegroundColor Green
    foreach ($file in $files) { Backup-File $file }

    # 1. Schema: archive metadata belongs only to ManagementTask.
    $schema = Replace-Once $schema @'
  @Prop({ type: String })
  updatedBy?: string;
'@ @'
  @Prop({ type: String })
  updatedBy?: string;

  @Prop({ type: Boolean, default: false, index: true })
  isArchived!: boolean;

  @Prop({ type: Date })
  archivedAt?: Date;

  @Prop({ type: String })
  archivedBy?: string;

  @Prop({ type: String, trim: true })
  archiveReason?: string;

  @Prop({ type: Date })
  restoredAt?: Date;

  @Prop({ type: String })
  restoredBy?: string;
'@ "tasks.schema.ts"

    # 2. DTO: archive reason is mandatory and validated.
    $dto = Replace-Once $dto @'
  Min,
} from 'class-validator';
'@ @'
  Min,
  MinLength,
  MaxLength,
} from 'class-validator';
'@ "dto.ts"
    $dto = $dto + @'

export class ArchiveTaskDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
'@

    # 3. Service dependencies and archive/restore workflows.
    $service = Replace-Once $service @'
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
'@ @'
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
'@ "tasks.service.ts"
    $service = Replace-Once $service @'
import { Model, Types } from 'mongoose';
'@ @'
import { ClientSession, Model, Types } from 'mongoose';
'@ "tasks.service.ts"
    $service = Replace-Once $service @'
import { CreateTaskDto, UpdateTaskDto } from './dto';
'@ @'
import { ArchiveTaskDto, CreateTaskDto, UpdateTaskDto } from './dto';
import { AuditService } from '../audit/audit.service';
import { UnitOfWork } from '../common/unit-of-work';
'@ "tasks.service.ts"
    $service = Replace-Once $service @'
  requireOrganizationContext,
} from '../organizations/organization-context';
'@ @'
  requireOrganizationContext,
  hasOrganizationRole,
} from '../organizations/organization-context';
'@ "tasks.service.ts"
    $service = Replace-Once $service @'
    @InjectModel(FarmWorker.name)
    private readonly workers: Model<FarmWorker>,
  ) {}
'@ @'
    @InjectModel(FarmWorker.name)
    private readonly workers: Model<FarmWorker>,
    private readonly audit: AuditService,
    private readonly unitOfWork: UnitOfWork,
  ) {}
'@ "tasks.service.ts"

    $service = Replace-Once $service @'
  findAll(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    return this.model
      .find(organizationFilter(context))
      .sort({ dueDate: 1 })
      .limit(500)
      .lean();
  }
'@ @'
  findAll(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    return this.model
      .find(organizationFilter(context, { isArchived: { $ne: true } }))
      .sort({ dueDate: 1 })
      .limit(500)
      .lean();
  }

  findArchived(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    this.assertArchivePermission(context);
    return this.model
      .find(organizationFilter(context, { isArchived: true }))
      .sort({ archivedAt: -1, dueDate: 1 })
      .limit(500)
      .lean();
  }

  private assertArchivePermission(context: OrganizationContext) {
    if (!hasOrganizationRole(context, ['owner', 'admin'])) {
      throw new ForbiddenException('Only organisation owners and administrators can archive, restore, or view archived tasks.');
    }
  }

  private trustedActorEmail(actorEmail: string): string {
    const value = typeof actorEmail === 'string' ? actorEmail.trim().toLowerCase() : '';
    if (!value || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(value)) {
      throw new BadRequestException('Authenticated actor email is required for task audit.');
    }
    return value;
  }

  async archive(
    id: string,
    dto: ArchiveTaskDto,
    rawContext: OrganizationContext,
    actorEmail: string,
  ) {
    const context = requireOrganizationContext(rawContext);
    this.assertArchivePermission(context);
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid task id');
    const reason = typeof dto?.reason === 'string' ? dto.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) {
      throw new BadRequestException('Archive reason must contain between 3 and 500 characters.');
    }
    const trustedEmail = this.trustedActorEmail(actorEmail);

    return this.unitOfWork.run(async (session: ClientSession) => {
      const updated = await this.model.findOneAndUpdate(
        organizationFilter(context, { _id: id, isArchived: { $ne: true } }),
        {
          $set: {
            isArchived: true,
            archivedAt: new Date(),
            archivedBy: context.userId,
            archiveReason: reason,
            updatedBy: context.userId,
          },
        },
        { new: true, runValidators: true, session },
      ).lean();

      if (!updated) throw new NotFoundException('Active task not found');
      await this.audit.recordForTenant(
        { tenantId: context.organizationId, actorEmail: trustedEmail },
        'TASK_ARCHIVED',
        'ManagementTask',
        String(updated._id),
        `Task ${updated.taskId} archived`,
        { taskId: updated.taskId, reason },
        session,
      );
      return updated;
    });
  }

  async restore(
    id: string,
    rawContext: OrganizationContext,
    actorEmail: string,
  ) {
    const context = requireOrganizationContext(rawContext);
    this.assertArchivePermission(context);
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid task id');
    const trustedEmail = this.trustedActorEmail(actorEmail);

    return this.unitOfWork.run(async (session: ClientSession) => {
      const updated = await this.model.findOneAndUpdate(
        organizationFilter(context, { _id: id, isArchived: true }),
        {
          $set: {
            isArchived: false,
            restoredAt: new Date(),
            restoredBy: context.userId,
            updatedBy: context.userId,
          },
          $unset: {
            archivedAt: 1,
            archivedBy: 1,
            archiveReason: 1,
          },
        },
        { new: true, runValidators: true, session },
      ).lean();

      if (!updated) throw new NotFoundException('Archived task not found');
      await this.audit.recordForTenant(
        { tenantId: context.organizationId, actorEmail: trustedEmail },
        'TASK_RESTORED',
        'ManagementTask',
        String(updated._id),
        `Task ${updated.taskId} restored`,
        { taskId: updated.taskId },
        session,
      );
      return updated;
    });
  }
'@ "tasks.service.ts"

    # 4. Controller: trusted email comes from authenticated req.user, never request body.
    $controller = Replace-Once $controller @'
  BadRequestException,
  Body,
'@ @'
  BadRequestException,
  Body,
  ForbiddenException,
'@ "tasks.controller.ts"
    $controller = Replace-Once $controller @'
import { CreateTaskDto, UpdateTaskDto } from './dto';
'@ @'
import { ArchiveTaskDto, CreateTaskDto, UpdateTaskDto } from './dto';
'@ "tasks.controller.ts"
    $controller = Replace-Once $controller @'
  private async context(req: any, organizationId?: string) {
'@ @'
  private actorEmail(req: any): string {
    const email = req.user?.email;
    if (typeof email !== 'string' || !email.trim()) {
      throw new ForbiddenException('Authenticated actor email is required.');
    }
    return email.trim();
  }

  private async context(req: any, organizationId?: string) {
'@ "tasks.controller.ts"
    $controller = Replace-Once $controller @'
  @Get()
  async all(@Req() req: any, @Headers('x-organization-id') organizationId?: string) {
'@ @'
  @Get('archived')
  async archived(@Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.findArchived(await this.context(req, organizationId));
  }

  @Get()
  async all(@Req() req: any, @Headers('x-organization-id') organizationId?: string) {
'@ "tasks.controller.ts"
    $controller = Replace-Once $controller @'
  @Patch(':id')
  async update(
'@ @'
  @Patch(':id/archive')
  async archive(
    @Param('id') id: string,
    @Body() dto: ArchiveTaskDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.archive(
      id,
      dto,
      await this.context(req, organizationId),
      this.actorEmail(req),
    );
  }

  @Patch(':id/restore')
  async restore(
    @Param('id') id: string,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.restore(
      id,
      await this.context(req, organizationId),
      this.actorEmail(req),
    );
  }

  @Patch(':id')
  async update(
'@ "tasks.controller.ts"

    # 5. Module: AuditModule; UnitOfWork is global via CommonModule at app root.
    $module = Replace-Once $module @'
import { OrganizationsModule } from '../organizations/organizations.module';
'@ @'
import { OrganizationsModule } from '../organizations/organizations.module';
import { AuditModule } from '../audit/audit.module';
'@ "tasks.module.ts"
    $module = Replace-Once $module @'
    OrganizationsModule,
'@ @'
    OrganizationsModule,
    AuditModule,
'@ "tasks.module.ts"

    # 6. Tests: inject transaction and audit collaborators, then cover archive contract.
    $spec = Replace-Once $spec @'
import { BadRequestException, NotFoundException } from '@nestjs/common';
'@ @'
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
'@ "tasks.service.spec.ts"
    $spec = Replace-Once $spec @'
  let workers: any;
'@ @'
  let workers: any;
  let audit: any;
  let unitOfWork: any;
'@ "tasks.service.spec.ts"
    $spec = Replace-Once $spec @'
    service = new TasksService(tasks, sequences, workers);
'@ @'
    audit = {
      recordForTenant: jest.fn().mockResolvedValue({}),
    };
    unitOfWork = {
      run: async (work: (session: any) => Promise<any>) => {
        const session = await connection.startSession();
        try {
          let result: any;
          await session.withTransaction(async () => {
            result = await work(session);
          });
          return result;
        } finally {
          await session.endSession();
        }
      },
    };
    service = new TasksService(tasks, sequences, workers, audit, unitOfWork);
'@ "tasks.service.spec.ts"
    $spec = Replace-Once $spec @'
  it('validates partial DTO fields at runtime', async () => {
'@ @'
  it('archives a task with reason and tenant-scoped audit in one transaction', async () => {
    const created = await service.create(createInput() as any, ctxA);
    const archived = await service.archive(
      String(created._id),
      { reason: 'Duplicate task entry' } as any,
      ctxA,
      'OWNER@example.com',
    );

    expect(archived.isArchived).toBe(true);
    expect(archived.archiveReason).toBe('Duplicate task entry');
    expect(archived.archivedBy).toBe(ctxA.userId);
    expect(audit.recordForTenant).toHaveBeenCalledWith(
      { tenantId: orgA, actorEmail: 'owner@example.com' },
      'TASK_ARCHIVED',
      'ManagementTask',
      String(created._id),
      expect.stringContaining(created.taskId),
      { taskId: created.taskId, reason: 'Duplicate task entry' },
      expect.anything(),
    );
    expect(await service.findAll(ctxA)).toHaveLength(0);
    expect(await service.findArchived(ctxA)).toHaveLength(1);
  });

  it('requires owner or admin role to archive and view archived tasks', async () => {
    const fieldWorkerContext = {
      organizationId: orgA,
      userId: 'field-worker',
      roles: ['field_worker'],
    } as OrganizationContext;

    const created = await service.create(createInput() as any, ctxA);
    await expect(
      service.archive(String(created._id), { reason: 'No longer needed' } as any, fieldWorkerContext, 'worker@example.com'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(() => service.findArchived(fieldWorkerContext)).toThrow(ForbiddenException);
  });

  it('rejects invalid archive reasons and duplicate archive attempts', async () => {
    const created = await service.create(createInput() as any, ctxA);
    await expect(
      service.archive(String(created._id), { reason: '  ' } as any, ctxA, 'owner@example.com'),
    ).rejects.toBeInstanceOf(BadRequestException);

    await service.archive(String(created._id), { reason: 'Superseded record' } as any, ctxA, 'owner@example.com');
    await expect(
      service.archive(String(created._id), { reason: 'Archive again' } as any, ctxA, 'owner@example.com'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('restores an archived task and writes a tenant-scoped audit event', async () => {
    const created = await service.create(createInput() as any, ctxA);
    await service.archive(String(created._id), { reason: 'Temporary archive' } as any, ctxA, 'owner@example.com');

    const restored = await service.restore(String(created._id), ctxA, 'ADMIN@example.com');
    expect(restored.isArchived).toBe(false);
    expect(restored.restoredBy).toBe(ctxA.userId);
    expect(restored.archiveReason).toBeUndefined();
    expect(audit.recordForTenant).toHaveBeenLastCalledWith(
      { tenantId: orgA, actorEmail: 'admin@example.com' },
      'TASK_RESTORED',
      'ManagementTask',
      String(created._id),
      expect.stringContaining(created.taskId),
      { taskId: created.taskId },
      expect.anything(),
    );
    expect(await service.findAll(ctxA)).toHaveLength(1);
    expect(await service.findArchived(ctxA)).toHaveLength(0);
  });

  it('does not allow another organisation to restore an archived task', async () => {
    const created = await service.create(createInput() as any, ctxA);
    await service.archive(String(created._id), { reason: 'Wrong tenant check' } as any, ctxA, 'owner@example.com');
    await expect(
      service.restore(String(created._id), ctxB, 'other@example.com'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('validates partial DTO fields at runtime', async () => {
'@ "tasks.service.spec.ts"

    Write-Host "Applying validated source updates..." -ForegroundColor Cyan
    Save-Text $schemaPath $schema
    Save-Text $dtoPath $dto
    Save-Text $servicePath $service
    Save-Text $controllerPath $controller
    Save-Text $modulePath $module
    Save-Text $specPath $spec

    Write-Host "`n========== SOURCE VERIFICATION ==========" -ForegroundColor Cyan
    $checks = @(
        @{ Path=$schemaPath; Text="isArchived"; Label="ManagementTask archive field" },
        @{ Path=$dtoPath; Text="class ArchiveTaskDto"; Label="Archive DTO" },
        @{ Path=$servicePath; Text="TASK_ARCHIVED"; Label="Archive audit action" },
        @{ Path=$servicePath; Text="TASK_RESTORED"; Label="Restore audit action" },
        @{ Path=$controllerPath; Text=":id/archive"; Label="Archive route" },
        @{ Path=$controllerPath; Text=":id/restore"; Label="Restore route" },
        @{ Path=$modulePath; Text="AuditModule"; Label="Audit module import" },
        @{ Path=$specPath; Text="restores an archived task"; Label="Restore test" }
    )
    foreach ($check in $checks) {
        $content = Get-Content -LiteralPath $check.Path -Raw
        Assert-Contains $content $check.Text $check.Label
        Write-Host "[PASS] $($check.Label)" -ForegroundColor Green
    }

    Write-Host "`n========== API TESTS ==========" -ForegroundColor Cyan
    Push-Location $RepoRoot
    try {
        npm --prefix apps/api test -- --runInBand
        if ($LASTEXITCODE -ne 0) { throw "API tests failed. Do not proceed to build until diagnosed." }

        Write-Host "`n========== API BUILD ==========" -ForegroundColor Cyan
        npm --prefix apps/api run build
        if ($LASTEXITCODE -ne 0) { throw "API build failed. Preserve backups and inspect compiler output." }

        Write-Host "`n========== GIT DIFF CHECK ==========" -ForegroundColor Cyan
        git diff --check
        if ($LASTEXITCODE -ne 0) { throw "git diff --check failed." }
    }
    finally { Pop-Location }

    Write-Host "`nSTAGE4YB1N BACKEND PASSED: source verification, API tests, API build, and diff check." -ForegroundColor Green
    Write-Host "Backups: $BackupRoot"
    Write-Host "Report:  $Report"
}
catch {
    Write-Host "`nSTAGE4YB1N STOPPED: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "No automatic rollback was attempted. Preserve current files and inspect the report."
    throw
}
finally {
    Stop-Transcript | Out-Null
}

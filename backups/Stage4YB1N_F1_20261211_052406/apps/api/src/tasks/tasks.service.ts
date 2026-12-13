import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { ManagementTask } from './tasks.schema';
import { TaskSequence } from './task-sequence.schema';
import { FarmWorker } from '../workforce/workforce.schema';
import { ArchiveTaskDto, CreateTaskDto, UpdateTaskDto } from './dto';
import { AuditService } from '../audit/audit.service';
import { UnitOfWork } from '../common/unit-of-work';
import {
  OrganizationContext,
  requireOrganizationContext,
  hasOrganizationRole,
} from '../organizations/organization-context';
import {
  organizationDocument,
  organizationFilter,
} from '../organizations/organization-scope';

@Injectable()
export class TasksService {
  constructor(
    @InjectModel(ManagementTask.name)
    private readonly model: Model<ManagementTask>,
    @InjectModel(TaskSequence.name)
    private readonly sequences: Model<TaskSequence>,
    @InjectModel(FarmWorker.name)
    private readonly workers: Model<FarmWorker>,
    private readonly audit: AuditService,
    private readonly unitOfWork: UnitOfWork,
  ) {}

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

  async listAssignableWorkers(rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);

    return this.workers
      .find({
        organizationId: context.organizationId,
        status: 'active',
      })
      .select({ _id: 1, workerCode: 1, displayName: 1 })
      .sort({ displayName: 1, workerCode: 1 })
      .lean();
  }

  private async resolveWorker(
    workerId: string,
    context: OrganizationContext,
  ) {
    if (!workerId || !Types.ObjectId.isValid(workerId)) {
      throw new BadRequestException('Select a valid registered worker.');
    }

    const worker = await this.workers
      .findOne({
        _id: workerId,
        organizationId: context.organizationId,
        status: 'active',
      })
      .lean();

    if (!worker) {
      throw new BadRequestException(
        'The selected worker must be active and registered in this organization.',
      );
    }

    return worker;
  }

  private async nextTaskId(context: OrganizationContext): Promise<string> {
    const filter = organizationFilter(context, { key: 'management-task' });

    // Reconcile the counter with existing management-task IDs.
    // $max never moves a previously allocated counter backwards.
    const existing = await this.model
      .find(organizationFilter(context, { taskId: /^TK-[0-9]+$/ }))
      .select({ taskId: 1 })
      .lean();

    const maxExisting = existing.reduce((max, task) => {
      const match = /^TK-([0-9]+)$/.exec(task.taskId);
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);

    if (!Number.isSafeInteger(maxExisting)) {
      throw new BadRequestException('Existing task sequence exceeds safe integer range.');
    }

    // Reconcile the counter without ever moving an existing value backwards.
    // Concurrent first-time upserts may race on the unique organisation/key
    // index. If another request wins that insert, reconcile the existing row.
    try {
      await this.sequences.updateOne(
        filter,
        {
          $max: { value: maxExisting },
          $setOnInsert: {
            organizationId: context.organizationId,
            key: 'management-task',
          },
        },
        { upsert: true },
      );
    } catch (error: any) {
      if (error?.code !== 11000) {
        throw error;
      }

      // Duplicate key means a concurrent request created the sequence.
      // This update must not upsert another row.
      const reconciliation = await this.sequences.updateOne(
        filter,
        { $max: { value: maxExisting } },
        { upsert: false },
      );

      if (reconciliation.matchedCount !== 1) {
        throw new BadRequestException(
          'Task sequence initialisation conflicted. Please retry the request.',
        );
      }
    }

    const sequence = await this.sequences
      .findOneAndUpdate(
        filter,
        { $inc: { value: 1 } },
        { new: true, upsert: false },
      )
      .lean();

    if (!sequence || !Number.isSafeInteger(sequence.value)) {
      throw new BadRequestException('Unable to allocate a valid task number.');
    }

    return `TK-${String(sequence.value).padStart(6, '0')}`;
  }

  async create(dto: CreateTaskDto, rawContext: OrganizationContext) {
    const context = requireOrganizationContext(rawContext);
    const worker = await this.resolveWorker(dto.responsibleWorkerId, context);
    const taskId = await this.nextTaskId(context);

    const payload = organizationDocument(context, {
      title: dto.title,
      workstream: dto.workstream,
      dueDate: dto.dueDate,
      priority: dto.priority,
      status: dto.status,
      completedDate: dto.completedDate,
      budgetUgx: dto.budgetUgx,
      actualCostUgx: dto.actualCostUgx,
      evidenceReference: dto.evidenceReference,
      notes: dto.notes,
      taskId,
      responsibleWorkerId: String(worker._id),
      responsiblePerson: worker.displayName,
      updatedBy: context.userId,
    });

    return this.model.create(payload);
  }

  async update(
    id: string,
    dto: UpdateTaskDto,
    rawContext: OrganizationContext,
  ) {
    const context = requireOrganizationContext(rawContext);

    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid task id');
    }

    const safeUpdate: Record<string, unknown> = {};

    const editableFields: (keyof UpdateTaskDto)[] = [
      'title',
      'workstream',
      'dueDate',
      'priority',
      'status',
      'completedDate',
      'budgetUgx',
      'actualCostUgx',
      'evidenceReference',
      'notes',
    ];

    for (const field of editableFields) {
      if (dto[field] !== undefined) {
        safeUpdate[field] = dto[field];
      }
    }

    if (dto.responsibleWorkerId !== undefined) {
      const worker = await this.resolveWorker(dto.responsibleWorkerId, context);
      safeUpdate.responsibleWorkerId = String(worker._id);
      safeUpdate.responsiblePerson = worker.displayName;
    }

    const hasEditableChanges =
      Object.keys(safeUpdate).length > 0 ||
      dto.responsibleWorkerId !== undefined;

    if (!hasEditableChanges) {
      throw new BadRequestException('Provide at least one task field to update.');
    }

    safeUpdate.updatedBy = context.userId;

    const updated = await this.model
      .findOneAndUpdate(
        organizationFilter(context, { _id: id }),
        { $set: safeUpdate },
        { new: true, runValidators: true },
      )
      .lean();

    if (!updated) {
      throw new NotFoundException('Task not found');
    }

    return updated;
  }
}

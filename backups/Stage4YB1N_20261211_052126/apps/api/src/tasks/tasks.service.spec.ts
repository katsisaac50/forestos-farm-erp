import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Model, Types, createConnection } from 'mongoose';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { TasksService } from './tasks.service';
import { ManagementTask, ManagementTaskSchema } from './tasks.schema';
import { TaskSequence, TaskSequenceSchema } from './task-sequence.schema';
import { UpdateTaskDto } from './dto';
import { OrganizationContext } from '../organizations/organization-context';

describe('TasksService', () => {
  let mongo: MongoMemoryReplSet;
  let connection: Connection;
  let tasks: Model<ManagementTask>;
  let sequences: Model<TaskSequence>;
  let service: TasksService;
  let workers: any;

  const orgA = new Types.ObjectId().toHexString();
  const orgB = new Types.ObjectId().toHexString();
  const workerId = new Types.ObjectId();

  const ctxA = {
    organizationId: orgA,
    userId: 'task-test-user-a',
    roles: ['owner'],
  } as OrganizationContext;

  const ctxB = {
    organizationId: orgB,
    userId: 'task-test-user-b',
    roles: ['owner'],
  } as OrganizationContext;

  const worker = {
    _id: workerId,
    organizationId: orgA,
    displayName: 'Test Field Worker',
    status: 'active',
  };

  const createInput = (overrides: Record<string, unknown> = {}) => ({
    title: 'Inspect eucalyptus block',
    workstream: 'Forestry',
    responsibleWorkerId: workerId.toHexString(),
    dueDate: '2027-01-15',
    ...overrides,
  });

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
    });

    connection = await createConnection(mongo.getUri()).asPromise();

    tasks = connection.model<ManagementTask>(
      ManagementTask.name,
      ManagementTaskSchema,
    );

    sequences = connection.model<TaskSequence>(
      TaskSequence.name,
      TaskSequenceSchema,
    );

    await Promise.all([tasks.init(), sequences.init()]);
  }, 180000);

  afterAll(async () => {
    if (connection) await connection.close();
    if (mongo) await mongo.stop();
  }, 30000);

  beforeEach(async () => {
    await Promise.all([
      tasks.deleteMany({}),
      sequences.deleteMany({}),
    ]);

    workers = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(worker),
      }),
    };

    service = new TasksService(tasks, sequences, workers);
  });

  it('allocates unique task IDs during concurrent first-time creation', async () => {
    const requests = Array.from({ length: 8 }, (_, index) =>
      service.create(
        createInput({ title: `Concurrent task ${index + 1}` }) as any,
        ctxA,
      ),
    );

    const created = await Promise.all(requests);
    const taskIds = created.map((task: any) => task.taskId);

    expect(new Set(taskIds).size).toBe(8);
    expect(taskIds.sort()).toEqual([
      'TK-000001',
      'TK-000002',
      'TK-000003',
      'TK-000004',
      'TK-000005',
      'TK-000006',
      'TK-000007',
      'TK-000008',
    ]);

    expect(await tasks.countDocuments({ organizationId: orgA })).toBe(8);
    expect(await sequences.countDocuments({
      organizationId: orgA,
      key: 'management-task',
    })).toBe(1);
  });

  it('starts numbering after the highest existing task ID', async () => {
    await tasks.create({
      organizationId: orgA,
      taskId: 'TK-000014',
      title: 'Existing task',
      workstream: 'Forestry',
      responsiblePerson: 'Legacy Worker',
      dueDate: new Date('2027-01-10'),
    });

    const created = await service.create(createInput() as any, ctxA);

    expect(created.taskId).toBe('TK-000015');
  });

  it('stores the selected registered worker and authenticated creator', async () => {
    const created = await service.create(createInput() as any, ctxA);

    expect(workers.findOne).toHaveBeenCalledWith({
      _id: workerId.toHexString(),
      organizationId: orgA,
      status: 'active',
    });

    expect(created.responsibleWorkerId).toBe(workerId.toHexString());
    expect(created.responsiblePerson).toBe('Test Field Worker');
    expect(created.organizationId).toBe(orgA);
    expect(created.createdBy).toBe(ctxA.userId);
  });

  it('rejects a worker who is not registered and active in the organisation', async () => {
    workers.findOne.mockReturnValueOnce({
      lean: jest.fn().mockResolvedValue(null),
    });

    await expect(
      service.create(createInput() as any, ctxA),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(await tasks.countDocuments({})).toBe(0);
    expect(await sequences.countDocuments({})).toBe(0);
  });

  it('rejects an invalid worker identifier', async () => {
    await expect(
      service.create(
        createInput({ responsibleWorkerId: 'not-an-object-id' }) as any,
        ctxA,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(workers.findOne).not.toHaveBeenCalled();
  });

  it('updates a single field without requiring the other task fields', async () => {
    const created = await service.create(createInput() as any, ctxA);

    const updated = await service.update(
      String(created._id),
      { status: 'In progress' } as UpdateTaskDto,
      ctxA,
    );

    expect(updated.status).toBe('In progress');
    expect(updated.title).toBe('Inspect eucalyptus block');
    expect(updated.updatedBy).toBe(ctxA.userId);
  });

  it('rejects an empty PATCH request', async () => {
    const created = await service.create(createInput() as any, ctxA);

    await expect(
      service.update(
        String(created._id),
        {} as UpdateTaskDto,
        ctxA,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not allow another organisation to update the task', async () => {
    const created = await service.create(createInput() as any, ctxA);

    await expect(
      service.update(
        String(created._id),
        { status: 'Completed' } as UpdateTaskDto,
        ctxB,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    const unchanged = await tasks.findById(created._id).lean();
    expect(unchanged?.status).toBe('Not started');
  });

  it('lists only tasks belonging to the active organisation', async () => {
    await service.create(createInput() as any, ctxA);

    await service.create(
      createInput({ title: 'Other organisation task' }) as any,
      ctxB,
    );

    const rows = await service.findAll(ctxA);

    expect(rows).toHaveLength(1);
    expect(rows[0].organizationId).toBe(orgA);
  });

  it('validates partial DTO fields at runtime', async () => {
    const valid = plainToInstance(UpdateTaskDto, {
      status: 'In progress',
    });

    await expect(validate(valid)).resolves.toHaveLength(0);

    const invalid = plainToInstance(UpdateTaskDto, {
      status: 'Started yesterday',
    });

    const errors = await validate(invalid);
    expect(errors.some((error) => error.property === 'status')).toBe(true);
  });

  it('rejects negative actual cost in the update DTO', async () => {
    const invalid = plainToInstance(UpdateTaskDto, {
      actualCostUgx: -100,
    });

    const errors = await validate(invalid);
    expect(errors.some((error) => error.property === 'actualCostUgx')).toBe(true);
  });
});
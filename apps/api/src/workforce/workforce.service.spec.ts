
import { WorkforceService } from './workforce.service';

describe('WorkforceService automatic references', () => {
  let workers: any;
  let tasks: any;
  let entries: any;
  let gl: any;
  let audit: any;
  let references: any;
  let service: WorkforceService;

  beforeEach(() => {
    workers = {
      exists: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({
        _id: 'worker-id',
        workerCode: 'WRK-MAS-2026-000001',
      }),
    };

    tasks = {
      exists: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({
        _id: 'task-id',
        taskCode: 'WFT-MAS-2026-000001',
      }),
      findOneAndUpdate: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          _id: 'task-id',
          taskCode: 'WFT-MAS-2026-000001',
        }),
      }),
    };

    entries = {};
    gl = {};

    audit = {
      record: jest.fn().mockResolvedValue(undefined),
    };

    // Generate deterministic references based on the requested prefix.
    references = {
      next: jest.fn(
        async (
          _organizationId: string,
          _documentType: string,
          prefix: string,
        ) => `${prefix}-MAS-2026-000001`,
      ),
    };

    service = new WorkforceService(
      workers,
      tasks,
      entries,
      gl,
      audit,
      references,
    );
  });

  describe('Worker references', () => {
    it('overwrites client-supplied worker codes with a generated reference', async () => {
      await service.createWorker(
        {
          workerCode: 'DUPLICATE-MANUAL-CODE',
          displayName: 'Field Worker',
          workerType: 'field_worker',
        },
        { email: 'manager@example.test' },
        'organization-id',
      );

      expect(references.next).toHaveBeenCalledWith(
        'organization-id',
        'workforce-worker',
        'WRK',
      );

      expect(workers.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workerCode: 'WRK-MAS-2026-000001',
          organizationId: 'organization-id',
          displayName: 'Field Worker',
        }),
      );

      expect(workers.create.mock.calls[0][0].workerCode).not.toBe(
        'DUPLICATE-MANUAL-CODE',
      );
    });
  });

  describe('Task references', () => {
    it('overwrites client-supplied task codes with a generated reference', async () => {
      await service.createTask(
        {
          taskCode: 'DUPLICATE-MANUAL-CODE',
          title: 'Weed Block A',
          activity: 'Weeding',
          plannedDate: '2026-12-17',
        },
        { email: 'manager@example.test' },
        'organization-id',
      );

      expect(references.next).toHaveBeenCalledWith(
        'organization-id',
        'workforce-task',
        'WFT',
      );

      expect(tasks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          taskCode: 'WFT-MAS-2026-000001',
          organizationId: 'organization-id',
          title: 'Weed Block A',
        }),
      );

      expect(tasks.create.mock.calls[0][0].taskCode).not.toBe(
        'DUPLICATE-MANUAL-CODE',
      );
    });

    it('does not allow clients to change a generated task reference during updates', async () => {
      await service.updateTask(
        'task-id',
        {
          title: 'Updated title',
          taskCode: 'FORGED-CODE',
          organizationId: 'other-org',
        },
        { email: 'manager@example.test' },
        'organization-id',
      );

      expect(tasks.findOneAndUpdate).toHaveBeenCalledWith(
        {
          _id: 'task-id',
          organizationId: 'organization-id',
        },
        {
          title: 'Updated title',
        },
        {
          new: true,
          runValidators: true,
        },
      );
    });
  });
});

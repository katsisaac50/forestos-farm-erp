import {
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { CaseEvidenceService } from './case-evidence.service';
import { OrganizationContextError } from '../organizations/organization-context';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { createHash } from 'crypto';

describe('CaseEvidenceService tenant boundary and private storage', () => {
  const organizationId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const otherOrganizationId = 'bbbbbbbbbbbbbbbbbbbbbbbb';

  const context = {
    organizationId,
    userId: '111111111111111111111111',
    roles: ['owner'],
  };

  let service: CaseEvidenceService;
  let evidence: any;
  let events: any;
  let cases: any;
  let incidents: any;
  let escalationEvents: any;
  let schedulerState: any;
  let audit: any;
  let uow: any;
  let storageRoot: string;
  let previousStorageDir: string | undefined;

  const leanResult = (value: any) => ({
    lean: jest.fn().mockResolvedValue(value),
  });

  const queryResult = (value: any) => ({
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(value),
  });

  beforeEach(async () => {
    previousStorageDir = process.env.EVIDENCE_STORAGE_DIR;
    storageRoot = await mkdtemp(join(tmpdir(), 'forestos-case-evidence-'));
    process.env.EVIDENCE_STORAGE_DIR = storageRoot;

    evidence = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn(),
      deleteOne: jest.fn().mockResolvedValue({ deletedCount: 1 }),
    };

    events = {
      find: jest.fn(),
      create: jest.fn(),
    };

    cases = {
      findOne: jest.fn(),
    };

    incidents = {};
    escalationEvents = {};
    schedulerState = {};
    audit = {
      recordForTenant: jest.fn().mockResolvedValue(undefined),
    };
    uow = {
      run: jest.fn(async (work: any) => work({})),
    };

    service = new CaseEvidenceService(
      evidence,
      events,
      cases,
      incidents,
      escalationEvents,
      schedulerState,
      audit,
      uow,
    );
  });

  afterEach(async () => {
    if (previousStorageDir === undefined) {
      delete process.env.EVIDENCE_STORAGE_DIR;
    } else {
      process.env.EVIDENCE_STORAGE_DIR = previousStorageDir;
    }

    if (storageRoot) {
      await rm(storageRoot, { recursive: true, force: true });
    }
  });

  it('rejects missing organization context before querying evidence', async () => {
    await expect(
      service.list('case-1', undefined as any),
    ).rejects.toThrow(OrganizationContextError);

    expect(cases.findOne).not.toHaveBeenCalled();
    expect(evidence.find).not.toHaveBeenCalled();
  });

  it('scopes case lookup and evidence creation to the trusted organization', async () => {
    const fileBuffer = Buffer.from('%PDF-1.7 service test');
    const caseRecord = {
      _id: 'case-1',
      caseCode: 'CASE-001',
    };
    const savedRecord = {
      _id: 'evidence-1',
      evidenceCode: 'EV-001',
      toObject: jest.fn().mockReturnValue({ _id: 'evidence-1' }),
    };

    cases.findOne.mockReturnValue(leanResult(caseRecord));
    evidence.create.mockResolvedValue(savedRecord);
    events.create.mockResolvedValue({});

    await service.uploadFile(
      'case-1',
      'EV-001',
      '  Supporting document  ',
      'owner@example.com',
      {
        buffer: fileBuffer,
        originalname: 'support.pdf',
      },
      {
        ...context,
        organizationId,
        forgedOrganizationId: otherOrganizationId,
      } as any,
    );

    expect(cases.findOne).toHaveBeenCalledWith({
      _id: 'case-1',
      organizationId,
    });

    expect(evidence.create).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        caseId: 'case-1',
        evidenceCode: 'EV-001',
        description: 'Supporting document',
        mimeType: 'application/pdf',
        sizeBytes: fileBuffer.length,
        status: 'active',
      }),
    );

    expect(events.create).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        evidenceId: 'evidence-1',
        eventType: 'uploaded',
      }),
    );

    const storedFileName = evidence.create.mock.calls[0][0].storedFileName;
    const storedBytes = await readFile(join(storageRoot, storedFileName));

    expect(storedBytes.equals(fileBuffer)).toBe(true);
    expect(evidence.create.mock.calls[0][0].sha256).toBe(
      createHash('sha256').update(fileBuffer).digest('hex'),
    );
  });

  it('returns not found when the case is outside the selected organization', async () => {
    cases.findOne.mockReturnValue(leanResult(null));

    await expect(
      service.uploadFile(
        'foreign-case',
        'EV-002',
        undefined,
        'owner@example.com',
        {
          buffer: Buffer.from('%PDF-1.7 foreign'),
          originalname: 'foreign.pdf',
        },
        context,
      ),
    ).rejects.toThrow(NotFoundException);

    expect(cases.findOne).toHaveBeenCalledWith({
      _id: 'foreign-case',
      organizationId,
    });
    expect(evidence.create).not.toHaveBeenCalled();
    expect(events.create).not.toHaveBeenCalled();
    expect(await readdir(storageRoot)).toHaveLength(0);
  });

  it('rolls back the evidence record and private file when event creation fails', async () => {
    const fileBuffer = Buffer.from('%PDF-1.7 rollback test');
    const savedRecord = {
      _id: 'evidence-rollback',
      evidenceCode: 'EV-ROLLBACK',
      toObject: jest.fn().mockReturnValue({}),
    };

    cases.findOne.mockReturnValue(
      leanResult({ _id: 'case-rollback', caseCode: 'CASE-R' }),
    );
    evidence.create.mockResolvedValue(savedRecord);
    events.create.mockRejectedValue(new Error('Event persistence failed'));

    await expect(
      service.uploadFile(
        'case-rollback',
        'EV-ROLLBACK',
        undefined,
        'owner@example.com',
        {
          buffer: fileBuffer,
          originalname: 'rollback.pdf',
        },
        context,
      ),
    ).rejects.toThrow('Event persistence failed');

    expect(evidence.deleteOne).toHaveBeenCalledWith({
      _id: 'evidence-rollback',
      organizationId,
    });
    expect(await readdir(storageRoot)).toHaveLength(0);
  });

  it('scopes evidence listing to the selected organization', async () => {
    cases.findOne.mockReturnValue(
      leanResult({ _id: 'case-1', caseCode: 'CASE-001' }),
    );
    evidence.find.mockReturnValue(queryResult([{ _id: 'evidence-1' }]));

    await service.list('case-1', context);

    expect(cases.findOne).toHaveBeenCalledWith({
      _id: 'case-1',
      organizationId,
    });
    expect(evidence.find).toHaveBeenCalledWith({
      caseId: 'case-1',
      status: { $ne: 'quarantined' },
      organizationId,
    });
  });

  it('scopes evidence and event history to the selected organization', async () => {
    evidence.findOne.mockReturnValue(
      leanResult({ _id: 'evidence-1', organizationId }),
    );
    events.find.mockReturnValue(queryResult([{ eventType: 'uploaded' }]));

    const result = await service.history('evidence-1', context);

    expect(evidence.findOne).toHaveBeenCalledWith({
      _id: 'evidence-1',
      organizationId,
    });
    expect(events.find).toHaveBeenCalledWith({
      evidenceId: 'evidence-1',
      organizationId,
    });
    expect(result.events).toHaveLength(1);
  });

  it('returns not found for evidence belonging to another organization', async () => {
    evidence.findOne.mockReturnValue(leanResult(null));

    await expect(
      service.history('foreign-evidence', context),
    ).rejects.toThrow(NotFoundException);

    expect(evidence.findOne).toHaveBeenCalledWith({
      _id: 'foreign-evidence',
      organizationId,
    });
    expect(events.find).not.toHaveBeenCalled();
  });

  it('updates and records review only within the selected organization', async () => {
    const record: any = {
      _id: 'evidence-review',
      evidenceCode: 'EV-REVIEW',
      status: 'active',
      sha256: 'abc123',
      save: jest.fn().mockResolvedValue(undefined),
      toObject: jest.fn().mockReturnValue({ status: 'active' }),
    };
    evidence.findOne.mockResolvedValue(record);
    events.create.mockResolvedValue({});

    await service.review(
      'evidence-review',
      'owner@example.com',
      'Review completed',
      'Verified document',
      context,
    );

    expect(evidence.findOne).toHaveBeenCalledWith({
      _id: 'evidence-review',
      organizationId,
    });
    expect(record.description).toBe('Verified document');
    expect(record.save).toHaveBeenCalledTimes(1);
    expect(events.create).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        evidenceId: 'evidence-review',
        eventType: 'reviewed',
        actor: 'owner@example.com',
      }),
    );
  });

  it('updates and records quarantine only within the selected organization', async () => {
    const record: any = {
      _id: 'evidence-quarantine',
      evidenceCode: 'EV-QUARANTINE',
      status: 'active',
      sha256: 'abc123',
      save: jest.fn().mockResolvedValue(undefined),
      toObject: jest.fn().mockReturnValue({ status: 'quarantined' }),
    };
    evidence.findOne.mockResolvedValue(record);
    events.create.mockResolvedValue({});

    await service.quarantine(
      'evidence-quarantine',
      'owner@example.com',
      'Integrity concern',
      context,
    );

    expect(evidence.findOne).toHaveBeenCalledWith({
      _id: 'evidence-quarantine',
      organizationId,
    });
    expect(record.status).toBe('quarantined');
    expect(record.save).toHaveBeenCalledTimes(1);
    expect(events.create).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        evidenceId: 'evidence-quarantine',
        eventType: 'quarantined',
      }),
    );
  });

  it('withholds a file and quarantines the record when SHA-256 integrity fails', async () => {
    const fileBuffer = Buffer.from('%PDF-1.7 corrupted content');
    const storedFileName = 'integrity-test.bin';
    await writeFile(join(storageRoot, storedFileName), fileBuffer);

    const record: any = {
      _id: 'evidence-integrity',
      evidenceCode: 'EV-INTEGRITY',
      storedFileName,
      originalFileName: 'integrity.pdf',
      mimeType: 'application/pdf',
      sizeBytes: fileBuffer.length,
      sha256: 'incorrect-hash',
      status: 'active',
      save: jest.fn().mockResolvedValue(undefined),
    };

    evidence.findOne.mockResolvedValue(record);
    events.create.mockResolvedValue({});

    await expect(
      service.downloadFile('evidence-integrity', context),
    ).rejects.toThrow(InternalServerErrorException);

    expect(evidence.findOne).toHaveBeenCalledWith({
      _id: 'evidence-integrity',
      organizationId,
    });
    expect(record.status).toBe('quarantined');
    expect(record.save).toHaveBeenCalledTimes(1);
    expect(events.create).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        evidenceId: 'evidence-integrity',
        eventType: 'quarantined',
      }),
    );
  });
});
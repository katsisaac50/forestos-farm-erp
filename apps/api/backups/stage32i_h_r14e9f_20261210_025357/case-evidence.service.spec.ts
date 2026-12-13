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
  let previousWebhookUrl: string | undefined;
  let previousWebhookToken: string | undefined;
  let previousMaxAttempts: string | undefined;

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
    previousWebhookUrl = process.env.RECOVERY_NOTIFICATION_WEBHOOK_URL;
    previousWebhookToken = process.env.RECOVERY_NOTIFICATION_WEBHOOK_TOKEN;
    previousMaxAttempts = process.env.RECOVERY_NOTIFICATION_MAX_ATTEMPTS;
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
    escalationEvents = {
      find: jest.fn(),
      findOne: jest.fn(),
      findOneAndUpdate: jest.fn(),
      updateOne: jest.fn(),
      countDocuments: jest.fn(),
    };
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
      { organizations: {} as any, listActiveOrganizationIds: jest.fn() } as any,
    );
  });

  afterEach(async () => {
    jest.restoreAllMocks();

    if (previousWebhookUrl === undefined) {
      delete process.env.RECOVERY_NOTIFICATION_WEBHOOK_URL;
    } else {
      process.env.RECOVERY_NOTIFICATION_WEBHOOK_URL = previousWebhookUrl;
    }

    if (previousWebhookToken === undefined) {
      delete process.env.RECOVERY_NOTIFICATION_WEBHOOK_TOKEN;
    } else {
      process.env.RECOVERY_NOTIFICATION_WEBHOOK_TOKEN = previousWebhookToken;
    }

    if (previousMaxAttempts === undefined) {
      delete process.env.RECOVERY_NOTIFICATION_MAX_ATTEMPTS;
    } else {
      process.env.RECOVERY_NOTIFICATION_MAX_ATTEMPTS = previousMaxAttempts;
    }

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
  it('rejects missing organization context before notification queue queries', async () => {
    await expect(
      service.processQueuedNotifications(undefined as any, 'owner@example.com'),
    ).rejects.toThrow(OrganizationContextError);

    await expect(
      service.retryFailedNotifications(undefined as any),
    ).rejects.toThrow(OrganizationContextError);

    expect(escalationEvents.find).not.toHaveBeenCalled();
    expect(escalationEvents.findOneAndUpdate).not.toHaveBeenCalled();
    expect(escalationEvents.updateOne).not.toHaveBeenCalled();
  });

  it('claims and completes queued notifications only inside the selected organization', async () => {
    process.env.RECOVERY_NOTIFICATION_WEBHOOK_URL = 'https://notify.example.test/events';
    process.env.RECOVERY_NOTIFICATION_MAX_ATTEMPTS = '5';

    const candidate = {
      _id: 'event-1',
      organizationId,
      deliveryStatus: 'queued',
      attemptCount: 0,
      dedupeKey: 'dedupe-1',
    };

    const claimed = {
      ...candidate,
      attemptCount: 1,
      claimToken: 'claim-token-1',
    };

    escalationEvents.find.mockReturnValue(queryResult([candidate]));
    escalationEvents.findOneAndUpdate.mockReturnValue(leanResult(claimed));
    escalationEvents.updateOne.mockResolvedValue({ modifiedCount: 1 });

    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 202,
    } as Response);

    const result = await service.processQueuedNotifications(
      context,
      'owner@example.com',
      3,
    );

    expect(escalationEvents.find).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        deliveryStatus: { $in: ['queued', 'failed'] },
      }),
    );

    const claimCall = escalationEvents.findOneAndUpdate.mock.calls[0];
    expect(claimCall[0]).toEqual(
      expect.objectContaining({
        organizationId,
        _id: 'event-1',
      }),
    );
    expect(claimCall[1].$set).toEqual(
      expect.objectContaining({
        providerName: 'webhook',
        claimToken: expect.any(String),
        claimUntil: expect.any(Date),
      }),
    );
    expect(claimCall[1].$inc).toEqual({ attemptCount: 1 });

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const completionCall = escalationEvents.updateOne.mock.calls[0];
    expect(completionCall[0]).toEqual(
      expect.objectContaining({
        organizationId,
        _id: 'event-1',
        deliveryStatus: 'queued',
        claimToken: claimCall[1].$set.claimToken,
      }),
    );
    expect(completionCall[1].$set).toEqual(
      expect.objectContaining({
        deliveryStatus: 'sent',
        channel: 'webhook',
      }),
    );
    expect(completionCall[1].$unset).toEqual(
      expect.objectContaining({
        claimToken: 1,
        claimUntil: 1,
      }),
    );

    expect(result).toEqual(
      expect.objectContaining({
        processed: 1,
        sent: 1,
        failed: 0,
        skipped: false,
      }),
    );
  });

  it('does not overwrite an event when the worker no longer owns its claim token', async () => {
    process.env.RECOVERY_NOTIFICATION_WEBHOOK_URL = 'https://notify.example.test/events';

    const candidate = {
      _id: 'event-stale',
      organizationId,
      deliveryStatus: 'queued',
      attemptCount: 0,
      dedupeKey: 'dedupe-stale',
    };

    const claimed = {
      ...candidate,
      attemptCount: 1,
      claimToken: 'claim-token-stale',
    };

    escalationEvents.find.mockReturnValue(queryResult([candidate]));
    escalationEvents.findOneAndUpdate.mockReturnValue(leanResult(claimed));
    escalationEvents.updateOne.mockResolvedValue({ modifiedCount: 0 });

    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
    } as Response);

    const result = await service.processQueuedNotifications(
      context,
      'owner@example.com',
      1,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const generatedClaimToken =
      escalationEvents.findOneAndUpdate.mock.calls[0][1].$set.claimToken;

    expect(generatedClaimToken).toEqual(expect.any(String));
    expect(generatedClaimToken).not.toBe('claim-token-stale');

    expect(escalationEvents.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        _id: 'event-stale',
        claimToken: generatedClaimToken,
      }),
      expect.objectContaining({
        $set: expect.objectContaining({ deliveryStatus: 'sent' }),
      }),
    );

    expect(result).toEqual(
      expect.objectContaining({
        processed: 1,
        sent: 0,
        failed: 0,
      }),
    );
  });

  it('requeues eligible failed events for this organization without sending them', async () => {
    process.env.RECOVERY_NOTIFICATION_MAX_ATTEMPTS = '5';

    const candidate = {
      _id: 'event-retry',
      organizationId,
      deliveryStatus: 'failed',
      attemptCount: 2,
    };

    escalationEvents.find.mockReturnValue(queryResult([candidate]));
    escalationEvents.findOneAndUpdate.mockReturnValue(
      leanResult({
        ...candidate,
        deliveryStatus: 'queued',
      }),
    );

    const fetchMock = jest.spyOn(globalThis, 'fetch');

    const result = await service.retryFailedNotifications(context, 4);

    expect(escalationEvents.find).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        deliveryStatus: 'failed',
        attemptCount: { $lt: 5 },
      }),
    );

    expect(escalationEvents.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        _id: 'event-retry',
        deliveryStatus: 'failed',
      }),
      expect.objectContaining({
        $set: expect.objectContaining({
          deliveryStatus: 'queued',
          nextAttemptAt: expect.any(Date),
        }),
        $unset: expect.objectContaining({
          claimToken: 1,
          claimUntil: 1,
        }),
      }),
      { new: true },
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual(
      expect.objectContaining({
        requeued: 1,
        limit: 4,
        maxAttempts: 5,
      }),
    );
  });
});
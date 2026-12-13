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
  let previousSchedulerEnabled: string | undefined;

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
    previousSchedulerEnabled = process.env.RECOVERY_ESCALATION_SCHEDULER_ENABLED;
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

    if (previousSchedulerEnabled === undefined) {
      delete process.env.RECOVERY_ESCALATION_SCHEDULER_ENABLED;
    } else {
      process.env.RECOVERY_ESCALATION_SCHEDULER_ENABLED = previousSchedulerEnabled;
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

  it('checks scheduler lease ownership before querying the notification queue', async () => {
    const assertWorkerLease = () => {
      throw new Error('tenant lease ownership lost');
    };

    await expect(
      service.processQueuedNotifications(
        context,
        'owner@example.com',
        3,
        assertWorkerLease,
      ),
    ).rejects.toThrow('tenant lease ownership lost');

    expect(escalationEvents.find).not.toHaveBeenCalled();
    expect(escalationEvents.findOneAndUpdate).not.toHaveBeenCalled();
    expect(escalationEvents.updateOne).not.toHaveBeenCalled();
  });

  it('does not start webhook delivery after scheduler lease ownership is lost following an event claim', async () => {
    process.env.RECOVERY_NOTIFICATION_WEBHOOK_URL = 'https://notify.example.test/events';
    process.env.RECOVERY_NOTIFICATION_MAX_ATTEMPTS = '5';

    const candidate = {
      _id: 'event-lease-lost',
      organizationId,
      deliveryStatus: 'queued',
      attemptCount: 0,
      dedupeKey: 'dedupe-lease-lost',
    };

    const claimed = {
      ...candidate,
      attemptCount: 1,
      claimToken: 'claim-token-lease-lost',
    };

    escalationEvents.find.mockReturnValue(queryResult([candidate]));
    escalationEvents.findOneAndUpdate.mockReturnValue(leanResult(claimed));

    const fetchMock = jest.spyOn(globalThis, 'fetch');
    let guardCalls = 0;
    const assertWorkerLease = () => {
      guardCalls += 1;
      if (guardCalls === 3) {
        throw new Error('tenant lease ownership lost');
      }
    };

    await expect(
      service.processQueuedNotifications(
        context,
        'owner@example.com',
        3,
        assertWorkerLease,
      ),
    ).rejects.toThrow('tenant lease ownership lost');

    expect(guardCalls).toBe(3);
    expect(escalationEvents.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(escalationEvents.updateOne).not.toHaveBeenCalled();
  });
  it('does not persist webhook outcome when scheduler lease ownership is lost during an in-flight request', async () => {
    process.env.RECOVERY_NOTIFICATION_WEBHOOK_URL = 'https://notify.example.test/events';
    process.env.RECOVERY_NOTIFICATION_MAX_ATTEMPTS = '5';

    const candidate = {
      _id: 'event-inflight-lease-lost',
      organizationId,
      deliveryStatus: 'queued',
      attemptCount: 0,
      dedupeKey: 'dedupe-inflight-lease-lost',
    };

    const claimed = {
      ...candidate,
      attemptCount: 1,
      claimToken: 'claim-token-inflight-lease-lost',
    };

    escalationEvents.find.mockReturnValue(queryResult([candidate]));
    escalationEvents.findOneAndUpdate.mockReturnValue(leanResult(claimed));

    let leaseLost = false;
    let guardCalls = 0;

    const assertWorkerLease = () => {
      guardCalls += 1;
      if (leaseLost) {
        throw new Error('tenant lease ownership lost during webhook request');
      }
    };

    const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      leaseLost = true;
      return {
        ok: true,
        status: 202,
      } as Response;
    });

    await expect(
      service.processQueuedNotifications(
        context,
        'owner@example.com',
        3,
        assertWorkerLease,
      ),
    ).rejects.toThrow('tenant lease ownership lost during webhook request');

    expect(guardCalls).toBe(5);
    expect(escalationEvents.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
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

  // R14E9F scheduler tests: isolated mocks; no timers or database connection.
  it('keeps the recovery scheduler disabled unless explicitly enabled', async () => {
    delete process.env.RECOVERY_ESCALATION_SCHEDULER_ENABLED;

    const registry = jest.fn();
    (service as any).registryWorker = {
      listActiveOrganizationIds: registry,
    };

    const result = await (service as any).runScheduledRecoveryEvaluation();

    expect(result).toEqual({
      enabled: false,
      processed: 0,
      failed: 0,
      skipped: 0,
    });
    expect(registry).not.toHaveBeenCalled();
  });

  it('paginates active organizations and never exceeds five concurrent tenant workers', async () => {
    process.env.RECOVERY_ESCALATION_SCHEDULER_ENABLED = 'true';

    const ids = [
      'aaaaaaaaaaaaaaaaaaaaaaaa',
      'bbbbbbbbbbbbbbbbbbbbbbbb',
      'cccccccccccccccccccccccc',
      'dddddddddddddddddddddddd',
      'eeeeeeeeeeeeeeeeeeeeeeee',
      'ffffffffffffffffffffffff',
    ];

    const registry = jest.fn()
      .mockResolvedValueOnce({
        organizationIds: ids.slice(0, 5),
        nextCursor: ids[4],
        hasMore: true,
      })
      .mockResolvedValueOnce({
        organizationIds: [ids[5]],
        nextCursor: null,
        hasMore: false,
      });

    (service as any).registryWorker = {
      listActiveOrganizationIds: registry,
    };

    let active = 0;
    let maximumActive = 0;

    jest.spyOn(service as any, 'runRecoveryForOrganization')
      .mockImplementation(async () => {
        active++;
        maximumActive = Math.max(maximumActive, active);
        await new Promise(resolve => setImmediate(resolve));
        active--;
        return { status: 'success' };
      });

    const result = await (service as any).runScheduledRecoveryEvaluation();

    expect(registry).toHaveBeenNthCalledWith(1, {
      afterId: null,
      limit: 200,
    });
    expect(registry).toHaveBeenNthCalledWith(2, {
      afterId: ids[4],
      limit: 200,
    });
    expect(result.organizationsDiscovered).toBe(6);
    expect(result.processed).toBe(6);
    expect(result.failed).toBe(0);
    expect(maximumActive).toBeLessThanOrEqual(5);
    expect(maximumActive).toBe(5);
  });

  it('isolates a tenant worker failure and continues processing other organizations', async () => {
    process.env.RECOVERY_ESCALATION_SCHEDULER_ENABLED = 'true';

    const ids = [
      'aaaaaaaaaaaaaaaaaaaaaaaa',
      'bbbbbbbbbbbbbbbbbbbbbbbb',
    ];

    (service as any).registryWorker = {
      listActiveOrganizationIds: jest.fn().mockResolvedValue({
        organizationIds: ids,
        nextCursor: null,
        hasMore: false,
      }),
    };

    jest.spyOn(service as any, 'runRecoveryForOrganization')
      .mockRejectedValueOnce(new Error('Tenant A failed'))
      .mockResolvedValueOnce({ status: 'success' });

    const result = await (service as any).runScheduledRecoveryEvaluation();

    expect(result.organizationsDiscovered).toBe(2);
    expect(result.failed).toBe(1);
    expect(result.processed).toBe(1);
    expect(result.skipped).toBe(0);
  });

  it('acquires and completes a lease using the same tenant and owner token', async () => {
    const ownerOrganization = 'aaaaaaaaaaaaaaaaaaaaaaaa';

    schedulerState.findOneAndUpdate = jest.fn().mockImplementation(
      (filter: any, update: any) => {
        const ownerToken = filter.ownerToken || update.$set.ownerToken;
        return leanResult({ ownerToken });
      },
    );

    jest.spyOn(service as any, 'runRecoveryEscalationEvaluation')
      .mockResolvedValue({ evaluated: 0 });

    jest.spyOn(service, 'processQueuedNotifications')
      .mockResolvedValue({ processed: 0 } as any);

    const result = await (service as any).runRecoveryForOrganization(
      ownerOrganization,
    );

    expect(result).toEqual({ status: 'success' });
    expect(schedulerState.findOneAndUpdate).toHaveBeenCalledTimes(2);

    const claimCall = schedulerState.findOneAndUpdate.mock.calls[0];
    const completionCall = schedulerState.findOneAndUpdate.mock.calls[1];

    expect(claimCall[0]).toEqual(expect.objectContaining({
      _id: `recovery-escalation-evaluator:${ownerOrganization}`,
      organizationId: ownerOrganization,
      $or: expect.any(Array),
    }));

    expect(claimCall[1].$set).toEqual(expect.objectContaining({
      organizationId: ownerOrganization,
      ownerToken: expect.any(String),
      leaseUntil: expect.any(Date),
    }));

    expect(completionCall[0]).toEqual(expect.objectContaining({
      _id: `recovery-escalation-evaluator:${ownerOrganization}`,
      organizationId: ownerOrganization,
      ownerToken: claimCall[1].$set.ownerToken,
    }));

    expect(completionCall[1].$inc).toEqual({ runCount: 1 });
    expect(completionCall[1].$unset).toEqual({
      ownerToken: 1,
      lastError: 1,
    });
  });

  it('skips a tenant when another worker already holds its lease', async () => {
    schedulerState.findOneAndUpdate = jest.fn().mockImplementation(() => {
      const error: any = new Error('Duplicate lease key');
      error.code = 11000;
      throw error;
    });

    const evaluation = jest.spyOn(
      service as any,
      'runRecoveryEscalationEvaluation',
    );

    const result = await (service as any).runRecoveryForOrganization(
      'aaaaaaaaaaaaaaaaaaaaaaaa',
    );

    expect(result).toEqual({
      status: 'skipped',
      reason: 'lease_held',
    });
    expect(evaluation).not.toHaveBeenCalled();
    expect(schedulerState.findOneAndUpdate).toHaveBeenCalledTimes(1);
  });

  it('does not complete a lease after ownership has been lost', async () => {
    let calls = 0;

    schedulerState.findOneAndUpdate = jest.fn().mockImplementation(
      (filter: any, update: any) => {
        calls++;
        if (calls === 1) {
          return leanResult({ ownerToken: update.$set.ownerToken });
        }
        return leanResult(null);
      },
    );

    jest.spyOn(service as any, 'runRecoveryEscalationEvaluation')
      .mockResolvedValue({ evaluated: 0 });

    jest.spyOn(service, 'processQueuedNotifications')
      .mockResolvedValue({ processed: 0 } as any);

    const result = await (service as any).runRecoveryForOrganization(
      'bbbbbbbbbbbbbbbbbbbbbbbb',
    );

    expect(result).toEqual({
      status: 'skipped',
      reason: 'lease_ownership_lost',
    });

    expect(schedulerState.findOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(schedulerState.findOneAndUpdate.mock.calls[1][0].ownerToken)
      .toBe(schedulerState.findOneAndUpdate.mock.calls[0][1].$set.ownerToken);
  });

  it('records a tenant-specific failure and releases only its owned lease', async () => {
    const ownerOrganization = 'cccccccccccccccccccccccc';

    schedulerState.findOneAndUpdate = jest.fn().mockImplementation(
      (filter: any, update: any) => {
        const ownerToken = filter.ownerToken || update.$set.ownerToken;
        return leanResult({ ownerToken });
      },
    );

    jest.spyOn(service as any, 'runRecoveryEscalationEvaluation')
      .mockRejectedValue(new Error('Evaluation failed safely'));

    await expect(
      (service as any).runRecoveryForOrganization(ownerOrganization),
    ).rejects.toThrow('Evaluation failed safely');

    expect(schedulerState.findOneAndUpdate).toHaveBeenCalledTimes(2);

    const failureCall = schedulerState.findOneAndUpdate.mock.calls[1];

    expect(failureCall[0]).toEqual(expect.objectContaining({
      _id: `recovery-escalation-evaluator:${ownerOrganization}`,
      organizationId: ownerOrganization,
      ownerToken: expect.any(String),
    }));

    expect(failureCall[1].$set).toEqual(expect.objectContaining({
      lastStatus: 'failed',
      lastError: 'Evaluation failed safely',
      leaseUntil: expect.any(Date),
    }));
  });
  describe('tenant lease heartbeat', () => {
    it('renews the tenant lease with the matching owner token', async () => {
      const ownerOrganization = 'dddddddddddddddddddddddd';
      let heartbeatCallback: (() => void) | undefined;
      let resolveEvaluation!: (value: any) => void;
      let markEvaluationStarted!: () => void;

      const evaluationStarted = new Promise<void>((resolve) => {
        markEvaluationStarted = resolve;
      });
      const evaluationPending = new Promise<any>((resolve) => {
        resolveEvaluation = resolve;
      });

      const timerHandle = { unref: jest.fn() } as any;
      const intervalSpy = jest.spyOn(global, 'setInterval')
        .mockImplementation(((callback: any) => {
          heartbeatCallback = callback;
          return timerHandle;
        }) as any);
      const clearIntervalSpy = jest.spyOn(global, 'clearInterval')
        .mockImplementation(() => undefined);

      try {
        schedulerState.findOneAndUpdate = jest.fn()
          .mockImplementation((filter: any, update: any) => {
            const ownerToken = filter.ownerToken || update.$set.ownerToken;
            return leanResult({ ownerToken });
          });

        jest.spyOn(service as any, 'runRecoveryEscalationEvaluation')
          .mockImplementation(() => {
            markEvaluationStarted();
            return evaluationPending;
          });

        const notifications = jest.spyOn(service, 'processQueuedNotifications')
          .mockResolvedValue({ processed: 0 } as any);

        const runPromise = (service as any).runRecoveryForOrganization(
          ownerOrganization,
        );

        await evaluationStarted;

        expect(heartbeatCallback).toEqual(expect.any(Function));
        expect(intervalSpy).toHaveBeenCalledTimes(1);
        expect(intervalSpy.mock.calls[0][1]).toBe(60000);
        expect(timerHandle.unref).toHaveBeenCalledTimes(1);

        heartbeatCallback!();
        await new Promise<void>((resolve) => setImmediate(resolve));

        resolveEvaluation({ evaluated: 0 });
        const result = await runPromise;

        expect(result).toEqual({ status: 'success' });
        expect(notifications).toHaveBeenCalledTimes(1);
        expect(schedulerState.findOneAndUpdate).toHaveBeenCalledTimes(3);

        const claimCall = schedulerState.findOneAndUpdate.mock.calls[0];
        const renewalCall = schedulerState.findOneAndUpdate.mock.calls[1];
        const completionCall = schedulerState.findOneAndUpdate.mock.calls[2];
        const ownerToken = claimCall[1].$set.ownerToken;

        expect(renewalCall[0]).toEqual({
          _id: `recovery-escalation-evaluator:${ownerOrganization}`,
          organizationId: ownerOrganization,
          ownerToken,
          leaseUntil: { $gt: expect.any(Date) },
        });

        expect(renewalCall[1].$set.leaseUntil).toEqual(expect.any(Date));
        expect(renewalCall[2]).toEqual({ new: true });

        expect(completionCall[0]).toEqual(expect.objectContaining({
          _id: `recovery-escalation-evaluator:${ownerOrganization}`,
          organizationId: ownerOrganization,
          ownerToken,
        }));

        expect(clearIntervalSpy).toHaveBeenCalledWith(timerHandle);
      } finally {
        intervalSpy.mockRestore();
        clearIntervalSpy.mockRestore();
      }
    });

    it('stops processing when heartbeat renewal reports lost ownership', async () => {
      const ownerOrganization = 'eeeeeeeeeeeeeeeeeeeeeeee';
      let heartbeatCallback: (() => void) | undefined;
      let resolveEvaluation!: (value: any) => void;
      let markEvaluationStarted!: () => void;

      const evaluationStarted = new Promise<void>((resolve) => {
        markEvaluationStarted = resolve;
      });
      const evaluationPending = new Promise<any>((resolve) => {
        resolveEvaluation = resolve;
      });

      const timerHandle = { unref: jest.fn() } as any;
      const intervalSpy = jest.spyOn(global, 'setInterval')
        .mockImplementation(((callback: any) => {
          heartbeatCallback = callback;
          return timerHandle;
        }) as any);
      const clearIntervalSpy = jest.spyOn(global, 'clearInterval')
        .mockImplementation(() => undefined);

      try {
        schedulerState.findOneAndUpdate = jest.fn()
          .mockImplementation((filter: any, update: any) => {
            const callNumber = schedulerState.findOneAndUpdate.mock.calls.length;

            if (callNumber === 1) {
              return leanResult({ ownerToken: update.$set.ownerToken });
            }

            if (callNumber === 2) {
              return leanResult(null);
            }

            return leanResult({ ownerToken: filter.ownerToken });
          });

        jest.spyOn(service as any, 'runRecoveryEscalationEvaluation')
          .mockImplementation(() => {
            markEvaluationStarted();
            return evaluationPending;
          });

        const notifications = jest.spyOn(service, 'processQueuedNotifications')
          .mockResolvedValue({ processed: 0 } as any);

        const runPromise = (service as any).runRecoveryForOrganization(
          ownerOrganization,
        );

        await evaluationStarted;

        expect(heartbeatCallback).toEqual(expect.any(Function));

        heartbeatCallback!();
        await new Promise<void>((resolve) => setImmediate(resolve));

        resolveEvaluation({ evaluated: 0 });

        await expect(runPromise).rejects.toThrow(
          'Recovery scheduler tenant lease ownership lost during heartbeat renewal.',
        );

        expect(notifications).not.toHaveBeenCalled();
        expect(schedulerState.findOneAndUpdate).toHaveBeenCalledTimes(3);

        const claimCall = schedulerState.findOneAndUpdate.mock.calls[0];
        const renewalCall = schedulerState.findOneAndUpdate.mock.calls[1];
        const failureCall = schedulerState.findOneAndUpdate.mock.calls[2];
        const ownerToken = claimCall[1].$set.ownerToken;

        expect(renewalCall[0]).toEqual(expect.objectContaining({
          _id: `recovery-escalation-evaluator:${ownerOrganization}`,
          organizationId: ownerOrganization,
          ownerToken,
        }));

        expect(failureCall[0]).toEqual({
          _id: `recovery-escalation-evaluator:${ownerOrganization}`,
          organizationId: ownerOrganization,
          ownerToken,
        });

        expect(failureCall[1].$set).toEqual(expect.objectContaining({
          lastStatus: 'failed',
          lastError: expect.stringContaining('ownership lost'),
        }));

        expect(clearIntervalSpy).toHaveBeenCalledWith(timerHandle);
      } finally {
        intervalSpy.mockRestore();
        clearIntervalSpy.mockRestore();
      }
    });
  });
  describe('scheduler lifecycle', () => {
    it('does not start the scheduler when the feature flag is disabled', () => {
      process.env.RECOVERY_ESCALATION_SCHEDULER_ENABLED = 'false';

      const intervalSpy = jest.spyOn(global, 'setInterval');
      const runSpy = jest.spyOn(service as any, 'runScheduledRecoveryEvaluation');

      service.onModuleInit();

      expect(intervalSpy).not.toHaveBeenCalled();
      expect(runSpy).not.toHaveBeenCalled();
      expect((service as any).schedulerTimer).toBeUndefined();
      expect((service as any).schedulerRunPromise).toBeUndefined();
    });

    it('starts the interval and launches an immediate run when enabled', () => {
      process.env.RECOVERY_ESCALATION_SCHEDULER_ENABLED = 'true';

      const timerHandle = { unref: jest.fn() };
      const intervalSpy = jest.spyOn(global, 'setInterval')
        .mockReturnValue(timerHandle as any);

      const runSpy = jest.spyOn(service as any, 'runScheduledRecoveryEvaluation')
        .mockResolvedValue({ evaluated: 0 });

      service.onModuleInit();

      expect(intervalSpy).toHaveBeenCalledTimes(1);
      expect(timerHandle.unref).toHaveBeenCalledTimes(1);
      expect(typeof intervalSpy.mock.calls[0][0]).toBe('function');
      expect(intervalSpy.mock.calls[0][1]).toEqual(expect.any(Number));
      expect(intervalSpy.mock.calls[0][1]).toBeGreaterThanOrEqual(300000);
      expect(intervalSpy.mock.calls[0][1]).toBeLessThanOrEqual(86400000);
      expect(runSpy).toHaveBeenCalledTimes(1);
      expect((service as any).schedulerTimer).toBeDefined();
    });

    it('clears the tracked run promise after successful execution', async () => {
      let resolveRun!: (value: any) => void;

      const pendingRun = new Promise<any>((resolve) => {
        resolveRun = resolve;
      });

      jest.spyOn(service as any, 'runScheduledRecoveryEvaluation')
        .mockReturnValue(pendingRun);

      (service as any).startSchedulerRun();

      expect((service as any).schedulerRunPromise).toBe(pendingRun);

      resolveRun({ evaluated: 0 });
      await pendingRun;
      await new Promise<void>((resolve) => setImmediate(resolve));

      expect((service as any).schedulerRunPromise).toBeUndefined();
    });

    it('logs a failed run and clears the tracked promise', async () => {
      const error = new Error('Lifecycle test failure');

      const runSpy = jest.spyOn(service as any, 'runScheduledRecoveryEvaluation')
        .mockRejectedValue(error);

      const loggerSpy = jest.spyOn((service as any).logger, 'error')
        .mockImplementation(() => undefined);

      (service as any).startSchedulerRun();

      expect(runSpy).toHaveBeenCalledTimes(1);

      await new Promise<void>((resolve) => setImmediate(resolve));

      expect(loggerSpy).toHaveBeenCalledWith(
        expect.stringContaining('Recovery escalation scheduler run failed'),
        error.stack,
      );
      expect((service as any).schedulerRunPromise).toBeUndefined();
    });

    it('prevents overlapping scheduler runs', async () => {
      let resolveRun!: (value: any) => void;

      const pendingRun = new Promise<any>((resolve) => {
        resolveRun = resolve;
      });

      const runSpy = jest.spyOn(service as any, 'runScheduledRecoveryEvaluation')
        .mockReturnValue(pendingRun);

      (service as any).startSchedulerRun();
      (service as any).startSchedulerRun();

      expect(runSpy).toHaveBeenCalledTimes(1);
      expect((service as any).schedulerRunPromise).toBe(pendingRun);

      resolveRun({ evaluated: 0 });
      await pendingRun;
      await new Promise<void>((resolve) => setImmediate(resolve));

      expect((service as any).schedulerRunPromise).toBeUndefined();
    });

    it('clears the interval and waits for an active run during shutdown', async () => {
      let resolveRun!: (value: any) => void;
      let shutdownFinished = false;

      const pendingRun = new Promise<any>((resolve) => {
        resolveRun = resolve;
      });

      const timerHandle = {} as any;
      (service as any).schedulerTimer = timerHandle;

      jest.spyOn(global, 'clearInterval')
        .mockImplementation(() => undefined);

      jest.spyOn(service as any, 'runScheduledRecoveryEvaluation')
        .mockReturnValue(pendingRun);

      (service as any).startSchedulerRun();

      const shutdown = service.onModuleDestroy().then(() => {
        shutdownFinished = true;
      });

      expect(global.clearInterval).toHaveBeenCalledWith(timerHandle);
      expect((service as any).schedulerTimer).toBeUndefined();

      await Promise.resolve();
      expect(shutdownFinished).toBe(false);

      resolveRun({ evaluated: 0 });
      await shutdown;

      expect(shutdownFinished).toBe(true);
      expect((service as any).schedulerRunPromise).toBeUndefined();
    });
  });

  describe('tenant-scoped storage operations', () => {
    const storageQuery = (records: any[]) => {
      const query: any = {
        select: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(records),
      };
      return query;
    };

    it('rejects storage health without a trusted organization context', async () => {
      await expect(
        service.storageHealth(undefined as any),
      ).rejects.toThrow(OrganizationContextError);
    });

    it('returns storage availability without exposing server paths or global counts', async () => {
      const result = await service.storageHealth(context);

      expect(result.storageConfigured).toBe(true);
      expect(result.storageDirectoryConfigured).toBe(true);
      expect(result).not.toHaveProperty('storageDirectory');
      expect(result).not.toHaveProperty('fileCount');
      expect(result).not.toHaveProperty('subdirectoryCount');
    });

    it('scans only the selected organization and omits global orphan inventory', async () => {
      const query = storageQuery([]);
      evidence.find.mockReturnValue(query);

      const result = await service.reconcileStorage(false, 'owner@example.com', context);

      expect(evidence.find).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId }),
      );
      expect(query.select).toHaveBeenCalled();
      expect(query.limit).toHaveBeenCalledWith(5001);
      expect(result.mode).toBe('dry_run');
      expect(result.organizationId).toBe(organizationId);
      expect(result.orphanInventoryAvailable).toBe(false);
      expect(result).not.toHaveProperty('orphanFiles');
      expect(result).not.toHaveProperty('orphanFileCount');
      expect(evidence.findOne).not.toHaveBeenCalled();
      expect(events.create).not.toHaveBeenCalled();
    });

    it('rechecks tenant ownership before quarantining a missing active record', async () => {
      const query = storageQuery([{
        _id: 'evidence-missing-1',
        evidenceCode: 'EV-MISSING-1',
        storedFileName: 'missing-evidence.pdf',
        sha256: 'expected-hash',
        sizeBytes: 123,
        status: 'active',
      }]);

      const record = {
        _id: 'evidence-missing-1',
        evidenceCode: 'EV-MISSING-1',
        sha256: 'expected-hash',
        status: 'active',
        save: jest.fn().mockResolvedValue(undefined),
      };

      evidence.find.mockReturnValue(query);
      evidence.findOne.mockResolvedValue(record);
      events.create.mockResolvedValue({});

      const result = await service.reconcileStorage(
        true,
        'owner@example.com',
        context,
      );

      expect(evidence.find).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId }),
      );

      expect(evidence.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId,
          _id: 'evidence-missing-1',
          status: 'active',
        }),
      );

      expect(record.status).toBe('quarantined');
      expect(record.save).toHaveBeenCalledTimes(1);

      expect(events.create).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId,
          evidenceId: 'evidence-missing-1',
          eventType: 'quarantined',
          actor: 'owner@example.com',
        }),
      );

      expect(result.mode).toBe('apply');
      expect(result.actions).toEqual([
        {
          type: 'quarantine_missing_record',
          evidenceId: 'evidence-missing-1',
        },
      ]);
      expect(result.orphanInventoryAvailable).toBe(false);
    });

    it('does not quarantine when the tenant-scoped record no longer exists', async () => {
      const query = storageQuery([{
        _id: 'evidence-raced-1',
        evidenceCode: 'EV-RACED-1',
        storedFileName: 'missing-after-scan.pdf',
        sha256: 'expected-hash',
        sizeBytes: 123,
        status: 'active',
      }]);

      evidence.find.mockReturnValue(query);
      evidence.findOne.mockResolvedValue(null);

      const result = await service.reconcileStorage(
        true,
        'owner@example.com',
        context,
      );

      expect(evidence.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId,
          _id: 'evidence-raced-1',
          status: 'active',
        }),
      );
      expect(events.create).not.toHaveBeenCalled();
      expect(result.actions).toEqual([]);
    });
  });
});
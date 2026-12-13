import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CaseEvidenceController } from './case-evidence.controller';

describe('CaseEvidenceController tenant authorization', () => {
  const requestedOrgId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const canonicalOrgId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const userId = '111111111111111111111111';

  const context = {
    organizationId: canonicalOrgId,
    userId,
    roles: ['owner'],
  };

  const request = {
    user: {
      sub: userId,
      email: ' OWNER@EXAMPLE.COM ',
    },
  };

  let controller: CaseEvidenceController;
  let service: any;
  let access: any;

  beforeEach(() => {
    service = {
      uploadFile: jest.fn().mockResolvedValue({ id: 'evidence-1' }),
      downloadFile: jest.fn().mockResolvedValue({
        mimeType: 'application/pdf',
        fileName: 'evidence.pdf',
        stream: { testStream: true },
      }),
      list: jest.fn().mockResolvedValue([]),
      history: jest.fn().mockResolvedValue({ evidence: {}, events: [] }),
      review: jest.fn().mockResolvedValue({ id: 'evidence-1' }),
      quarantine: jest.fn().mockResolvedValue({ id: 'evidence-1' }),
      processQueuedNotifications: jest.fn().mockResolvedValue({ processed: 0 }),
      retryFailedNotifications: jest.fn().mockResolvedValue({ requeued: 0 }),
      storageHealth: jest.fn().mockResolvedValue({ storageConfigured: true }),
      reconcileStorage: jest.fn().mockResolvedValue({ mode: 'dry_run' }),
    };

    access = {
      resolveContext: jest.fn().mockResolvedValue(context),
    };

    controller = new CaseEvidenceController(service, access);
  });

  it('resolves organization membership and forwards canonical context for all six evidence routes', async () => {
    const file = {
      buffer: Buffer.from('%PDF-1.7 test'),
      originalname: 'evidence.pdf',
    };
    const body = {
      caseId: 'case-1',
      evidenceCode: 'EV-001',
      description: 'Supporting document',
      organizationId: 'forged-body-organization',
    };
    const response = {
      setHeader: jest.fn(),
    } as any;

    const endpoints = [
      {
        name: 'upload',
        invoke: () => controller.upload(file, body, request, requestedOrgId),
        verify: () =>
          expect(service.uploadFile).toHaveBeenCalledWith(
            'case-1',
            'EV-001',
            'Supporting document',
            'owner@example.com',
            file,
            context,
          ),
      },
      {
        name: 'download',
        invoke: () => controller.download('evidence-1', response, request, requestedOrgId),
        verify: () => {
          expect(service.downloadFile).toHaveBeenCalledWith('evidence-1', context);
          expect(response.setHeader).toHaveBeenCalled();
        },
      },
      {
        name: 'list',
        invoke: () => controller.list('case-1', request, requestedOrgId),
        verify: () => expect(service.list).toHaveBeenCalledWith('case-1', context),
      },
      {
        name: 'history',
        invoke: () => controller.history('evidence-1', request, requestedOrgId),
        verify: () => expect(service.history).toHaveBeenCalledWith('evidence-1', context),
      },
      {
        name: 'review',
        invoke: () =>
          controller.review(
            'evidence-1',
            { reason: 'Reviewed', description: 'Verified' } as any,
            request,
            requestedOrgId,
          ),
        verify: () =>
          expect(service.review).toHaveBeenCalledWith(
            'evidence-1',
            'owner@example.com',
            'Reviewed',
            'Verified',
            context,
          ),
      },
      {
        name: 'quarantine',
        invoke: () =>
          controller.quarantine(
            'evidence-1',
            { reason: 'Integrity concern' } as any,
            request,
            requestedOrgId,
          ),
        verify: () =>
          expect(service.quarantine).toHaveBeenCalledWith(
            'evidence-1',
            'owner@example.com',
            'Integrity concern',
            context,
          ),
      },
    ];

    for (const endpoint of endpoints) {
      jest.clearAllMocks();

      await endpoint.invoke();

      expect(access.resolveContext).toHaveBeenCalledTimes(1);
      expect(access.resolveContext).toHaveBeenCalledWith(userId, requestedOrgId);
      endpoint.verify();
    }
  });

  it('rejects a missing authenticated user ID before service access', async () => {
    await expect(
      controller.list('case-1', { user: {} }, requestedOrgId),
    ).rejects.toThrow(BadRequestException);

    expect(access.resolveContext).not.toHaveBeenCalled();
    expect(service.list).not.toHaveBeenCalled();
  });

  it('rejects a missing organization header before service access', async () => {
    await expect(
      controller.list('case-1', request, undefined),
    ).rejects.toThrow('Set X-Organization-Id');

    expect(access.resolveContext).not.toHaveBeenCalled();
    expect(service.list).not.toHaveBeenCalled();
  });

  it.each(['manager', 'finance', 'viewer'])(
    'rejects selected-organization role %s',
    async (role) => {
      access.resolveContext.mockResolvedValue({
        ...context,
        roles: [role],
      });

      await expect(
        controller.list('case-1', request, requestedOrgId),
      ).rejects.toThrow(ForbiddenException);

      expect(service.list).not.toHaveBeenCalled();
    },
  );

  it('rejects membership resolution failures before service access', async () => {
    access.resolveContext.mockRejectedValue(
      new ForbiddenException('Organization membership is inactive'),
    );

    await expect(
      controller.history('evidence-1', request, requestedOrgId),
    ).rejects.toThrow(ForbiddenException);

    expect(service.history).not.toHaveBeenCalled();
  });

  it('requires an authenticated email for manual evidence actions', async () => {
    const requestWithoutEmail = {
      user: { sub: userId },
    };

    await expect(
      controller.review(
        'evidence-1',
        { reason: 'Review reason' } as any,
        requestWithoutEmail,
        requestedOrgId,
      ),
    ).rejects.toThrow('Authenticated user email is missing');

    expect(service.review).not.toHaveBeenCalled();
  });

  it('does not trust an organization ID supplied in the upload body', async () => {
    const file = {
      buffer: Buffer.from('%PDF-1.7 test'),
      originalname: 'evidence.pdf',
    };

    await controller.upload(
      file,
      {
        caseId: 'case-1',
        evidenceCode: 'EV-001',
        organizationId: 'forged-body-organization',
      },
      request,
      requestedOrgId,
    );

    expect(service.uploadFile).toHaveBeenCalledWith(
      'case-1',
      'EV-001',
      undefined,
      'owner@example.com',
      file,
      context,
    );

    expect(service.uploadFile.mock.calls[0][5].organizationId).toBe(canonicalOrgId);
  });
  it.each([
    ['deliver', (controller: CaseEvidenceController, body: any) =>
      controller.deliverRecoveryNotifications(body, request, requestedOrgId)],
    ['retry', (controller: CaseEvidenceController, body: any) =>
      controller.retryFailedRecoveryNotifications(body, request, requestedOrgId)],
  ])('authorizes %s using selected organization and normalized actor email', async (operation, invoke) => {
    const body = { limit: 3 };

    await invoke(controller, body);

    expect(access.resolveContext).toHaveBeenCalledWith(userId, requestedOrgId);

    if (operation === 'deliver') {
      expect(service.processQueuedNotifications).toHaveBeenCalledWith(
        context,
        'owner@example.com',
        3,
      );
    } else {
      expect(service.retryFailedNotifications).toHaveBeenCalledWith(
        context,
        3,
      );
    }
  });

  it.each([
    ['deliver', (controller: CaseEvidenceController) =>
      controller.deliverRecoveryNotifications({}, request, undefined)],
    ['retry', (controller: CaseEvidenceController) =>
      controller.retryFailedRecoveryNotifications({}, request, undefined)],
  ])('rejects %s when the organization header is missing', async (operation, invoke) => {
    await expect(invoke(controller)).rejects.toThrow('Set X-Organization-Id');

    expect(access.resolveContext).not.toHaveBeenCalled();
    expect(service.processQueuedNotifications).not.toHaveBeenCalled();
    expect(service.retryFailedNotifications).not.toHaveBeenCalled();
  });

  it.each([
    ['deliver', (controller: CaseEvidenceController) =>
      controller.deliverRecoveryNotifications({}, request, requestedOrgId)],
    ['retry', (controller: CaseEvidenceController) =>
      controller.retryFailedRecoveryNotifications({}, request, requestedOrgId)],
  ])('rejects %s for a non-owner organization member', async (operation, invoke) => {
    access.resolveContext.mockResolvedValue({
      ...context,
      roles: ['manager'],
    });

    await expect(invoke(controller)).rejects.toThrow(ForbiddenException);

    expect(service.processQueuedNotifications).not.toHaveBeenCalled();
    expect(service.retryFailedNotifications).not.toHaveBeenCalled();
  });

  it('authorizes storage health through selected organization membership', async () => {
    await controller.storageHealth(request, requestedOrgId);

    expect(access.resolveContext).toHaveBeenCalledWith(userId, requestedOrgId);
    expect(service.storageHealth).toHaveBeenCalledWith(context);
  });

  it('authorizes storage reconciliation and forwards normalized actor email', async () => {
    const body = { apply: false };

    await controller.reconcile(body, request, requestedOrgId);

    expect(access.resolveContext).toHaveBeenCalledWith(userId, requestedOrgId);
    expect(service.reconcileStorage).toHaveBeenCalledWith(
      false,
      'owner@example.com',
      context,
    );
  });

  it.each([
    ['storage health', (instance: CaseEvidenceController) =>
      instance.storageHealth(request, undefined)],
    ['storage reconciliation', (instance: CaseEvidenceController) =>
      instance.reconcile({ apply: true }, request, undefined)],
  ])('rejects %s when organization header is missing', async (_operation, invoke) => {
    await expect(invoke(controller)).rejects.toThrow('Set X-Organization-Id');

    expect(access.resolveContext).not.toHaveBeenCalled();
    expect(service.storageHealth).not.toHaveBeenCalled();
    expect(service.reconcileStorage).not.toHaveBeenCalled();
  });

  it.each([
    ['storage health', (instance: CaseEvidenceController) =>
      instance.storageHealth(request, requestedOrgId)],
    ['storage reconciliation', (instance: CaseEvidenceController) =>
      instance.reconcile({ apply: true }, request, requestedOrgId)],
  ])('rejects %s for a non-owner organization member', async (_operation, invoke) => {
    access.resolveContext.mockResolvedValue({
      ...context,
      roles: ['manager'],
    });

    await expect(invoke(controller)).rejects.toThrow(ForbiddenException);

    expect(service.storageHealth).not.toHaveBeenCalled();
    expect(service.reconcileStorage).not.toHaveBeenCalled();
  });
});
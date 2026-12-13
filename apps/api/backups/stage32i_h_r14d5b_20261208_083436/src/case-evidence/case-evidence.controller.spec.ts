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
});
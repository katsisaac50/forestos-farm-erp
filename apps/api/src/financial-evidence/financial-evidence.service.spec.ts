import {
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { FinancialEvidenceService } from './financial-evidence.service';

describe('FinancialEvidenceService', () => {
  const context = {
    organizationId: 'ORG-A',
    userId: 'USER-A',
    roles: ['owner'],
  };

  let service: FinancialEvidenceService;
  let evidence: any;
  let actions: any;
  let createdDocument: any;

  const query = (result: any[] = []) => ({
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(result),
  });

  beforeEach(() => {
    createdDocument = undefined;

    evidence = jest.fn().mockImplementation((payload: any) => {
      createdDocument = {
        ...payload,
        save: jest.fn().mockResolvedValue(undefined),
      };

      return createdDocument;
    });

    evidence.find = jest.fn().mockReturnValue(query());
    evidence.findOne = jest.fn();

    actions = {
      exists: jest.fn(),
    };

    service = new FinancialEvidenceService(
      evidence,
      actions,
    );
  });

  it('scopes evidence listing to the active organisation', async () => {
    await service.list(context, '2026-12');

    expect(evidence.find).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'ORG-A',
        month: '2026-12',
      }),
    );
  });

  it('rejects invalid evidence review statuses', async () => {
    await expect(
      service.list(context, '2026-12', 'Unapproved'),
    ).rejects.toThrow(BadRequestException);

    expect(evidence.find).not.toHaveBeenCalled();
  });

  it('checks linked corrective actions within the active organisation', async () => {
    actions.exists.mockResolvedValue(null);

    await expect(
      service.create(
        context,
        {
          month: '2026-12',
          evidenceType: 'Receipt',
          title: 'Supplier receipt',
          description: 'Receipt for approved procurement',
          reference: 'REC-001',
          sourceActionId: 'ACT-OTHER',
        } as any,
        'reviewer@example.com',
      ),
    ).rejects.toThrow(BadRequestException);

    expect(actions.exists).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'ORG-A',
        actionId: 'ACT-OTHER',
      }),
    );

    expect(evidence).not.toHaveBeenCalled();
  });

  it('creates evidence with organisation identity and authenticated actor', async () => {
    await service.create(
      context,
      {
        month: '2026-12',
        evidenceType: 'Receipt',
        title: '  Supplier receipt  ',
        description: '  Supporting receipt for procurement  ',
        reference: '  REC-002  ',
      } as any,
      'reviewer@example.com',
    );

    expect(evidence).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'ORG-A',
        month: '2026-12',
        evidenceType: 'Receipt',
        title: 'Supplier receipt',
        description: 'Supporting receipt for procurement',
        reference: 'REC-002',
        reviewStatus: 'Pending review',
        history: expect.arrayContaining([
          expect.objectContaining({
            event: 'Evidence reference registered',
            actor: 'reviewer@example.com',
          }),
        ]),
      }),
    );

    expect(createdDocument.save).toHaveBeenCalled();
  });

  it('does not review evidence belonging to another organisation', async () => {
    evidence.findOne.mockResolvedValue(null);

    await expect(
      service.review(
        context,
        'EVD-OTHER',
        {
          reviewStatus: 'Accepted',
          reviewNote: 'Verified successfully',
        } as any,
        'reviewer@example.com',
      ),
    ).rejects.toThrow(NotFoundException);

    expect(evidence.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'ORG-A',
        evidenceId: 'EVD-OTHER',
      }),
    );
  });
});

import { NotFoundException } from '@nestjs/common';
import { FinancialActionCentreService } from './financial-action-centre.service';

describe('FinancialActionCentreService', () => {
  const context = {
    organizationId: 'ORG-A',
    userId: 'USER-A',
    roles: ['owner'],
  };

  let service: FinancialActionCentreService;
  let actions: any;
  let investigations: any;
  let reconciliations: any;

  const query = (result: any[] = []) => ({
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(result),
    sort: jest.fn().mockReturnThis(),
  });

  beforeEach(() => {
    actions = {
      find: jest.fn().mockReturnValue(query()),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
      findOne: jest.fn(),
    };

    investigations = {
      find: jest.fn().mockReturnValue(query()),
    };

    reconciliations = {
      find: jest.fn().mockReturnValue(query()),
    };

    service = new FinancialActionCentreService(
      actions,
      investigations,
      reconciliations,
    );
  });

  it('scopes investigation and reconciliation source queries to the active organisation', async () => {
    await service.list(context, '2026-12');

    expect(investigations.find).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'ORG-A',
        month: '2026-12',
      }),
    );

    expect(reconciliations.find).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'ORG-A',
        month: '2026-12',
      }),
    );
  });

  it('scopes the final action list to the active organisation', async () => {
    await service.list(context, '2026-12');

    expect(actions.find).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'ORG-A',
        month: '2026-12',
      }),
    );
  });

  it('creates tenant-qualified action references', async () => {
    investigations.find.mockReturnValue(
      query([
        {
          investigationId: 'INV-001',
          title: 'Unresolved investigation',
          description: 'Review the discrepancy',
          priority: 'High',
        },
      ]),
    );

    await service.list(context, '2026-12');

    expect(actions.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'ORG-A',
        sourceType: 'Investigation',
        sourceReference: 'ORG-A:Investigation:INV-001',
      }),
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          organizationId: 'ORG-A',
          sourceReference: 'ORG-A:Investigation:INV-001',
        }),
      }),
      { upsert: true },
    );
  });

  it('does not update an action belonging to another organisation', async () => {
    actions.findOne.mockResolvedValue(null);

    await expect(
      service.update(
        context,
        'ACT-OTHER',
        { actionNote: 'Updated note' } as any,
        'user@example.com',
      ),
    ).rejects.toThrow(NotFoundException);

    expect(actions.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'ORG-A',
        actionId: 'ACT-OTHER',
      }),
    );
  });

  it('records the authenticated actor when completing an action', async () => {
    const action: any = {
      status: 'In progress',
      history: [],
      save: jest.fn().mockResolvedValue(undefined),
    };

    actions.findOne.mockResolvedValue(action);

    await service.update(
      context,
      'ACT-001',
      {
        status: 'Completed',
        verificationNote: 'Verified against supporting records',
      } as any,
      'reviewer@example.com',
    );

    expect(action.completedBy).toBe('reviewer@example.com');
    expect(action.completedAt).toBeInstanceOf(Date);
    expect(action.history).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          actor: 'reviewer@example.com',
          event: 'Status changed',
        }),
      ]),
    );

    expect(action.save).toHaveBeenCalled();
  });
});

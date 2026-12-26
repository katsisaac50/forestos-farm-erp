import {
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';

import { TreeInventoryController } from './tree-inventory.controller';

describe('TreeInventoryController tenant boundary and authorization', () => {
  const organizationId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const userId = '111111111111111111111111';

  const managerContext = {
    organizationId,
    userId,
    roles: ['manager'],
  };

  const request = {
    user: {
      sub: userId,
      email: 'manager@example.test',
      roles: ['owner'],
    },
  };

  let controller: TreeInventoryController;
  let service: any;
  let organizationAccess: any;

  beforeEach(() => {
    jest.clearAllMocks();

    service = {
      listPlantationRows: jest.fn().mockResolvedValue([]),
      createPlantationRow: jest.fn().mockResolvedValue({ created: true }),
      listCohorts: jest.fn().mockResolvedValue([]),
      createCohort: jest.fn().mockResolvedValue({ created: true }),
      listCampaigns: jest.fn().mockResolvedValue([]),
      listInventorySnapshots: jest.fn().mockResolvedValue([]),
      createCampaign: jest.fn().mockResolvedValue({ created: true }),
      submitCampaign: jest.fn().mockResolvedValue({ submitted: true }),
      startCampaignReview: jest.fn().mockResolvedValue({ underReview: true }),
      approveCampaign: jest.fn().mockResolvedValue({ approved: true }),
      rejectCampaign: jest.fn().mockResolvedValue({ rejected: true }),
      listCensusRows: jest.fn().mockResolvedValue([]),
      createCensusRow: jest.fn().mockResolvedValue({ created: true }),
      verifyCensusRow: jest.fn().mockResolvedValue({ verified: true }),
      rejectCensusRow: jest.fn().mockResolvedValue({ rejected: true }),
      listSamplePlots: jest.fn().mockResolvedValue([]),
      createSamplePlot: jest.fn().mockResolvedValue({ created: true }),
      listPlotMeasurements: jest.fn().mockResolvedValue([]),
      createPlotMeasurement: jest.fn().mockResolvedValue({ created: true }),
      listMortalityObservations: jest.fn().mockResolvedValue([]),
      createMortalityObservation: jest.fn().mockResolvedValue({ created: true }),
      listReplantingEvents: jest.fn().mockResolvedValue([]),
      createReplantingEvent: jest.fn().mockResolvedValue({ created: true }),
    };

    organizationAccess = {
      resolveContext: jest.fn().mockResolvedValue(managerContext),
    };

    controller = new TreeInventoryController(
      service,
      organizationAccess,
    );
  });

  it('rejects requests without X-Organization-Id', async () => {
    await expect(
      controller.listCohorts(request, undefined),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.listCohorts).not.toHaveBeenCalled();
  });

  it('rejects requests without an authenticated user ID', async () => {
    await expect(
      controller.listCohorts({ user: {} }, organizationId),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(organizationAccess.resolveContext).not.toHaveBeenCalled();
    expect(service.listCohorts).not.toHaveBeenCalled();
  });

  it('resolves trusted organization membership before listing cohorts', async () => {
    await controller.listCohorts(request, organizationId);

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(
      userId,
      organizationId,
    );

    expect(service.listCohorts).toHaveBeenCalledWith(managerContext);
  });

  it('allows a viewer to read inventory records', async () => {
    const viewerContext = {
      ...managerContext,
      roles: ['viewer'],
    };

    organizationAccess.resolveContext.mockResolvedValue(viewerContext);

    await controller.listCampaigns(request, organizationId);

    expect(service.listCampaigns).toHaveBeenCalledWith(viewerContext);
  });

  it('does not trust JWT owner claims when membership is viewer-only', async () => {
    organizationAccess.resolveContext.mockResolvedValue({
      ...managerContext,
      roles: ['viewer'],
    });

    await expect(
      controller.createCampaign(
        {} as any,
        request,
        organizationId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(service.createCampaign).not.toHaveBeenCalled();
  });

  it('denies viewers permission to create planting cohorts', async () => {
    organizationAccess.resolveContext.mockResolvedValue({
      ...managerContext,
      roles: ['viewer'],
    });

    await expect(
      controller.createCohort(
        {} as any,
        request,
        organizationId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(service.createCohort).not.toHaveBeenCalled();
  });

  it('allows a field worker to submit census rows', async () => {
    const fieldContext = {
      ...managerContext,
      roles: ['field_worker'],
    };

    organizationAccess.resolveContext.mockResolvedValue(fieldContext);

    const dto = {
      campaignId: '222222222222222222222222',
      blockId: 'BLOCK-01',
    };

    await controller.createCensusRow(
      dto as any,
      request,
      organizationId,
    );

    expect(service.createCensusRow).toHaveBeenCalledWith(
      dto,
      request.user,
      fieldContext,
    );
  });

  it('denies a field worker permission to create campaigns', async () => {
    organizationAccess.resolveContext.mockResolvedValue({
      ...managerContext,
      roles: ['field_worker'],
    });

    await expect(
      controller.createCampaign(
        {} as any,
        request,
        organizationId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(service.createCampaign).not.toHaveBeenCalled();
  });

  it('allows a manager to create campaigns', async () => {
    const dto = {
      campaignCode: 'CENSUS-2026-01',
    };

    await controller.createCampaign(
      dto as any,
      request,
      organizationId,
    );

    expect(service.createCampaign).toHaveBeenCalledWith(
      dto,
      request.user,
      managerContext,
    );
  });

  it('passes campaign filters to the census row listing service', async () => {
    const campaignId = '222222222222222222222222';

    await controller.listCensusRows(
      request,
      organizationId,
      campaignId,
    );

    expect(service.listCensusRows).toHaveBeenCalledWith(
      managerContext,
      campaignId,
    );
  });

  it('allows a manager to create a sample plot', async () => {
    const dto = {
      blockId: 'BLOCK-01',
      plotCode: 'PLOT-001',
    };

    await controller.createSamplePlot(
      dto as any,
      request,
      organizationId,
    );

    expect(service.createSamplePlot).toHaveBeenCalledWith(
      dto,
      request.user,
      managerContext,
    );
  });

  it('allows a field worker to record plot measurements', async () => {
    const fieldContext = {
      ...managerContext,
      roles: ['field_worker'],
    };

    organizationAccess.resolveContext.mockResolvedValue(fieldContext);

    const dto = {
      plotId: '333333333333333333333333',
      treesAssessed: 20,
      livingTrees: 18,
    };

    await controller.createPlotMeasurement(
      dto as any,
      request,
      organizationId,
    );

    expect(service.createPlotMeasurement).toHaveBeenCalledWith(
      dto,
      request.user,
      fieldContext,
    );
  });

  it('allows finance membership to read plot measurements', async () => {
    const financeContext = {
      ...managerContext,
      roles: ['finance'],
    };

    organizationAccess.resolveContext.mockResolvedValue(financeContext);

    await controller.listPlotMeasurements(request, organizationId);

    expect(service.listPlotMeasurements).toHaveBeenCalledWith(
      financeContext,
      undefined,
    );
  });

    it('allows authorised readers to list mortality observations with filters', async () => {
    const blockId = 'BLOCK-01';
    const cohortId = '222222222222222222222222';

    await controller.listMortalityObservations(
      request,
      organizationId,
      blockId,
      cohortId,
    );

    expect(service.listMortalityObservations).toHaveBeenCalledWith(
      managerContext,
      { blockId, cohortId },
    );
  });

  it('allows field workers to record mortality observations', async () => {
    const fieldContext = {
      ...managerContext,
      roles: ['field_worker'],
    };

    organizationAccess.resolveContext.mockResolvedValue(fieldContext);

    const dto = {
      blockId: 'BLOCK-01',
      observedDate: '2026-12-23',
      treesAffected: 3,
      condition: 'dead_standing',
    };

    await controller.createMortalityObservation(
      dto as any,
      request,
      organizationId,
    );

    expect(service.createMortalityObservation).toHaveBeenCalledWith(
      dto,
      request.user,
      fieldContext,
    );
  });

  it('denies viewers permission to record mortality observations', async () => {
    organizationAccess.resolveContext.mockResolvedValue({
      ...managerContext,
      roles: ['viewer'],
    });

    await expect(
      controller.createMortalityObservation(
        {} as any,
        request,
        organizationId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(service.createMortalityObservation).not.toHaveBeenCalled();
  });

  it('allows authorised readers to list replanting events with filters', async () => {
    const blockId = 'BLOCK-01';
    const status = 'submitted';

    await controller.listReplantingEvents(
      request,
      organizationId,
      blockId,
      status,
    );

    expect(service.listReplantingEvents).toHaveBeenCalledWith(
      managerContext,
      { blockId, status },
    );
  });

  it('allows field workers to submit replanting events', async () => {
    const fieldContext = {
      ...managerContext,
      roles: ['field_worker'],
    };

    organizationAccess.resolveContext.mockResolvedValue(fieldContext);

    const dto = {
      eventCode: 'REPLANT-001',
      reason: 'mortality_replacement',
      newCohort: {
        blockId: 'BLOCK-01',
        cohortCode: 'COHORT-REPLANT-001',
      },
    };

    await controller.createReplantingEvent(
      dto as any,
      request,
      organizationId,
    );

    expect(service.createReplantingEvent).toHaveBeenCalledWith(
      dto,
      request.user,
      fieldContext,
    );
  });

  it('denies viewers permission to submit replanting events', async () => {
    organizationAccess.resolveContext.mockResolvedValue({
      ...managerContext,
      roles: ['viewer'],
    });

    await expect(
      controller.createReplantingEvent(
        {} as any,
        request,
        organizationId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(service.createReplantingEvent).not.toHaveBeenCalled();
  });

  it('rejects replanting-event listing without X-Organization-Id', async () => {
    await expect(
      controller.listReplantingEvents(request, undefined),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(service.listReplantingEvents).not.toHaveBeenCalled();
  });

  it('TI-06F: membership resolution failure prevents inventory service access', async () => {
    organizationAccess.resolveContext.mockRejectedValue(
      new ForbiddenException('Organisation membership is inactive'),
    );

    await expect(
      controller.listCohorts(request, organizationId),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(organizationAccess.resolveContext).toHaveBeenCalledWith(
      userId,
      organizationId,
    );
    expect(service.listCohorts).not.toHaveBeenCalled();
  });

  it('allows a manager to verify a census row', async () => {
    const rowId = 'bbbbbbbbbbbbbbbbbbbbbbbb';

    await controller.verifyCensusRow(
      rowId,
      request,
      organizationId,
    );

    expect(service.verifyCensusRow).toHaveBeenCalledWith(
      rowId,
      request.user,
      managerContext,
    );
  });

  it('allows a manager to reject a census row', async () => {
    const rowId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
    const dto = {
      reason: 'Count does not reconcile with the field records',
    };

    await controller.rejectCensusRow(
      rowId,
      dto as any,
      request,
      organizationId,
    );

    expect(service.rejectCensusRow).toHaveBeenCalledWith(
      rowId,
      dto.reason,
      request.user,
      managerContext,
    );
  });

  it('denies a field worker permission to verify a census row', async () => {
    organizationAccess.resolveContext.mockResolvedValue({
      ...managerContext,
      roles: ['field_worker'],
    });

    await expect(
      controller.verifyCensusRow(
        'bbbbbbbbbbbbbbbbbbbbbbbb',
        request,
        organizationId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(service.verifyCensusRow).not.toHaveBeenCalled();
  });

  it('denies a viewer permission to reject a census row', async () => {
    organizationAccess.resolveContext.mockResolvedValue({
      ...managerContext,
      roles: ['viewer'],
    });

    await expect(
      controller.rejectCensusRow(
        'bbbbbbbbbbbbbbbbbbbbbbbb',
        { reason: 'Incorrect count' } as any,
        request,
        organizationId,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(service.rejectCensusRow).not.toHaveBeenCalled();
  });

    describe('census campaign lifecycle authorization', () => {
    const campaignId = 'cccccccccccccccccccccccc';

    it('allows a manager to submit a campaign', async () => {
      await controller.submitCampaign(
        campaignId,
        request,
        organizationId,
      );

      expect(service.submitCampaign).toHaveBeenCalledWith(
        campaignId,
        request.user,
        managerContext,
      );
    });

    it('allows a manager to start an independent campaign review', async () => {
      await controller.startCampaignReview(
        campaignId,
        request,
        organizationId,
      );

      expect(service.startCampaignReview).toHaveBeenCalledWith(
        campaignId,
        request.user,
        managerContext,
      );
    });

    it('allows a manager to approve a campaign', async () => {
      await controller.approveCampaign(
        campaignId,
        request,
        organizationId,
      );

      expect(service.approveCampaign).toHaveBeenCalledWith(
        campaignId,
        request.user,
        managerContext,
      );
    });

    it('allows a manager to reject a campaign with a reason', async () => {
      const dto = { reason: 'Campaign evidence is incomplete' };

      await controller.rejectCampaign(
        campaignId,
        dto as any,
        request,
        organizationId,
      );

      expect(service.rejectCampaign).toHaveBeenCalledWith(
        campaignId,
        dto,
        request.user,
        managerContext,
      );
    });

    it('denies field workers campaign submission', async () => {
      organizationAccess.resolveContext.mockResolvedValue({
        ...managerContext,
        roles: ['field_worker'],
      });

      await expect(
        controller.submitCampaign(
          campaignId,
          request,
          organizationId,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(service.submitCampaign).not.toHaveBeenCalled();
    });

    it('denies viewers campaign approval', async () => {
      organizationAccess.resolveContext.mockResolvedValue({
        ...managerContext,
        roles: ['viewer'],
      });

      await expect(
        controller.approveCampaign(
          campaignId,
          request,
          organizationId,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(service.approveCampaign).not.toHaveBeenCalled();
    });
  });

  it('allows viewers to retrieve tenant-scoped inventory snapshot history', async () => {
    const viewerContext = { ...managerContext, roles: ['viewer'] };
    organizationAccess.resolveContext.mockResolvedValue(viewerContext);

    await controller.listInventorySnapshots(
      request, organizationId, 'BLOCK-001', undefined,
    );

    expect(service.listInventorySnapshots).toHaveBeenCalledWith(
      viewerContext,
      { blockId: 'BLOCK-001', campaignId: undefined },
    );
  });


  it('allows managers to register a permanent plantation row', async () => {
    await controller.createPlantationRow(
      { blockId: 'BLOCK-001' } as any,
      request,
      organizationId,
    );
    expect(service.createPlantationRow).toHaveBeenCalledWith(
      { blockId: 'BLOCK-001' },
      request.user,
      managerContext,
    );
  });

  it('allows tenant members to list permanent plantation rows', async () => {
    await controller.listPlantationRows(request, organizationId, 'BLOCK-001', 'active');
    expect(service.listPlantationRows).toHaveBeenCalledWith(
      managerContext,
      'BLOCK-001',
      'active',
    );
  });


});
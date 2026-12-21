import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

import { TreeInventoryService } from './tree-inventory.service';
import { OrganizationContext } from '../organizations/organization-context';

describe('TreeInventoryService', () => {
  const orgA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const ctx = {
    organizationId: orgA,
    userId: '111111111111111111111111',
    roles: ['owner'],
  } as OrganizationContext;

  const user = { email: ' OWNER@EXAMPLE.COM ' };
  const session = {};

  let plantations: any;
  let cohorts: any;
  let campaigns: any;
  let censusRows: any;
  let samplePlots: any;
  let plotMeasurements: any;
  let audit: any;
  let uow: any;
  let service: TreeInventoryService;

  const query = (value: any) => {
    const q: any = {
      sort: jest.fn(() => q),
      select: jest.fn(() => q),
      session: jest.fn(() => q),
      lean: jest.fn().mockResolvedValue(value),
    };
    return q;
  };

  const sessionQuery = (value: any) => {
    const q: any = {
      session: jest.fn(() => q),
      lean: jest.fn().mockResolvedValue(value),
    };
    return q;
  };

  beforeEach(() => {
    plantations = {
      exists: jest.fn(),
      find: jest.fn(),
    };

    cohorts = {
      find: jest.fn(),
      create: jest.fn(),
    };

    campaigns = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
    };

    censusRows = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
    };

    samplePlots = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
    };

    plotMeasurements = {
      find: jest.fn(),
      create: jest.fn(),
    };

    audit = {
      recordForTenant: jest.fn().mockResolvedValue(undefined),
    };

    uow = {
      run: jest.fn(async (work: any) => work(session)),
    };

    service = new TreeInventoryService(
      plantations,
      cohorts,
      campaigns,
      censusRows,
      samplePlots,
      plotMeasurements,
      audit,
      uow,
    );
  });

  it('scopes cohort listing to the resolved organisation', async () => {
    const rows = [{ _id: 'cohort-1' }];
    const q = query(rows);
    cohorts.find.mockReturnValue(q);

    await expect(service.listCohorts(ctx)).resolves.toBe(rows);

    expect(cohorts.find).toHaveBeenCalledWith({
      organizationId: orgA,
    });
    expect(q.sort).toHaveBeenCalledWith({
      plantingDate: -1,
      cohortCode: 1,
    });
  });

  it('rejects missing organisation context', () => {
    expect(() => service.listCohorts(undefined as any)).toThrow();
  });

  it('rejects cohort creation when the block belongs to another organisation', async () => {
    const q: any = {
      session: jest.fn().mockResolvedValue(null),
    };
    plantations.exists.mockReturnValue(q);

    await expect(
      service.createCohort(
        {
          blockId: 'foreign-block',
          cohortCode: 'COHORT-001',
          plantingDate: '2026-01-01',
          species: 'Eucalyptus',
          cloneOrProvenance: 'GU7',
          plantedTrees: 100,
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(NotFoundException);

    expect(plantations.exists).toHaveBeenCalledWith({
      organizationId: orgA,
      blockId: 'foreign-block',
    });
    expect(cohorts.create).not.toHaveBeenCalled();
  });

  it('rejects planned trees below actual planted trees', async () => {
    await expect(
      service.createCohort(
        {
          blockId: 'BLOCK-001',
          cohortCode: 'COHORT-001',
          plantingDate: '2026-01-01',
          species: 'Eucalyptus',
          cloneOrProvenance: 'GU7',
          plantedTrees: 100,
          plannedTrees: 90,
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(uow.run).not.toHaveBeenCalled();
  });

  it('rejects campaign creation when a requested block is not tenant-owned', async () => {
    const q = query([]);
    plantations.find.mockReturnValue(q);

    await expect(
      service.createCampaign(
        {
          campaignCode: 'CAMP-001',
          campaignName: 'Initial census',
          blockIds: ['foreign-block'],
          censusDate: '2026-12-01',
          methodology: 'full_census',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(NotFoundException);

    expect(plantations.find).toHaveBeenCalledWith({
      organizationId: orgA,
      blockId: { $in: ['foreign-block'] },
    });
    expect(campaigns.create).not.toHaveBeenCalled();
  });

  it('rejects census counts that do not reconcile', async () => {
    await expect(
      service.createCensusRow(
        {
          campaignId: 'campaign-1',
          blockId: 'BLOCK-001',
          rowCode: 'ROW-001',
          originalPositions: 100,
          livingHealthy: 70,
          livingDamaged: 10,
          deadStanding: 5,
          deadFallen: 0,
          missingPositions: 0,
          harvestedPositions: 0,
          otherRemovedPositions: 0,
          surveyDate: '2026-12-01',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(uow.run).not.toHaveBeenCalled();
  });

  it('rejects census rows for campaigns outside the allowed statuses', async () => {
    campaigns.findOne.mockReturnValue(
      sessionQuery({
        _id: 'campaign-1',
        status: 'approved',
        blockIds: ['BLOCK-001'],
      }),
    );

    await expect(
      service.createCensusRow(
        {
          campaignId: 'campaign-1',
          blockId: 'BLOCK-001',
          rowCode: 'ROW-001',
          originalPositions: 10,
          livingHealthy: 8,
          deadStanding: 2,
          surveyDate: '2026-12-01',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(ConflictException);

    expect(censusRows.create).not.toHaveBeenCalled();
  });

  it('returns an existing identical offline census submission', async () => {
    const existing = {
      _id: 'existing-row',
      blockId: 'BLOCK-001',
      rowCode: 'ROW-001',
      originalPositions: 10,
      livingHealthy: 8,
      livingDamaged: 0,
      deadStanding: 2,
      deadFallen: 0,
      missingPositions: 0,
      harvestedPositions: 0,
      otherRemovedPositions: 0,
      surveyDate: new Date('2026-12-01'),
    };

    campaigns.findOne.mockReturnValue(
      sessionQuery({
        _id: 'campaign-1',
        status: 'in_progress',
        blockIds: ['BLOCK-001'],
      }),
    );

    const blockQuery: any = {
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    };
    plantations.exists.mockReturnValue(blockQuery);

    censusRows.findOne.mockReturnValue(sessionQuery(existing));

    const result = await service.createCensusRow(
      {
        campaignId: 'campaign-1',
        blockId: 'BLOCK-001',
        rowCode: 'ROW-001',
        originalPositions: 10,
        livingHealthy: 8,
        deadStanding: 2,
        surveyDate: '2026-12-01',
        clientSubmissionId: 'offline-001',
      } as any,
      user,
      ctx,
    );

    expect(result).toBe(existing);
    expect(censusRows.create).not.toHaveBeenCalled();
  });

  it('rejects reuse of an offline submission ID with a different survey date', async () => {
    campaigns.findOne.mockReturnValue(
      sessionQuery({
        _id: 'campaign-1',
        status: 'in_progress',
        blockIds: ['BLOCK-001'],
      }),
    );

    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    censusRows.findOne.mockReturnValue(
      sessionQuery({
        blockId: 'BLOCK-001',
        rowCode: 'ROW-001',
        originalPositions: 10,
        livingHealthy: 8,
        livingDamaged: 0,
        deadStanding: 2,
        deadFallen: 0,
        missingPositions: 0,
        harvestedPositions: 0,
        otherRemovedPositions: 0,
        surveyDate: new Date('2026-12-01'),
      }),
    );

    await expect(
      service.createCensusRow(
        {
          campaignId: 'campaign-1',
          blockId: 'BLOCK-001',
          rowCode: 'ROW-001',
          originalPositions: 10,
          livingHealthy: 8,
          deadStanding: 2,
          surveyDate: '2026-12-02',
          clientSubmissionId: 'offline-001',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects reuse of an offline submission ID with different notes', async () => {
    campaigns.findOne.mockReturnValue(
      sessionQuery({
        _id: 'campaign-1',
        status: 'in_progress',
        blockIds: ['BLOCK-001'],
      }),
    );

    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    censusRows.findOne.mockReturnValue(
      sessionQuery({
        blockId: 'BLOCK-001',
        rowCode: 'ROW-001',
        originalPositions: 10,
        livingHealthy: 8,
        livingDamaged: 0,
        deadStanding: 2,
        deadFallen: 0,
        missingPositions: 0,
        harvestedPositions: 0,
        otherRemovedPositions: 0,
        surveyDate: new Date('2026-12-01'),
        notes: 'Original field note',
      }),
    );

    await expect(
      service.createCensusRow(
        {
          campaignId: 'campaign-1',
          blockId: 'BLOCK-001',
          rowCode: 'ROW-001',
          originalPositions: 10,
          livingHealthy: 8,
          deadStanding: 2,
          surveyDate: '2026-12-01',
          notes: 'Changed field note',
          clientSubmissionId: 'offline-001',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('returns the existing record after a concurrent identical offline submission', async () => {
    const existing = {
      _id: 'existing-row',
      blockId: 'BLOCK-001',
      rowCode: 'ROW-001',
      originalPositions: 10,
      livingHealthy: 8,
      livingDamaged: 0,
      deadStanding: 2,
      deadFallen: 0,
      missingPositions: 0,
      harvestedPositions: 0,
      otherRemovedPositions: 0,
      surveyDate: new Date('2026-12-01'),
      notes: 'Field note',
    };

    campaigns.findOne.mockReturnValue(
      sessionQuery({
        _id: 'campaign-1',
        status: 'in_progress',
        blockIds: ['BLOCK-001'],
      }),
    );

    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    censusRows.findOne
      .mockReturnValueOnce(sessionQuery(null))
      .mockReturnValueOnce(query(existing));

    const duplicateError: any = new Error(
      'E11000 duplicate key error: uniq_census_row_offline_submission_per_campaign',
    );
    duplicateError.code = 11000;
    duplicateError.keyPattern = {
      organizationId: 1,
      campaignId: 1,
      clientSubmissionId: 1,
    };

    censusRows.create.mockRejectedValue(duplicateError);

    const result = await service.createCensusRow(
      {
        campaignId: 'campaign-1',
        blockId: 'BLOCK-001',
        rowCode: 'ROW-001',
        originalPositions: 10,
        livingHealthy: 8,
        deadStanding: 2,
        surveyDate: '2026-12-01',
        notes: 'Field note',
        clientSubmissionId: 'offline-001',
      } as any,
      user,
      ctx,
    );

    expect(result).toBe(existing);
    expect(censusRows.findOne).toHaveBeenCalledTimes(2);
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('does not treat a duplicate from another unique index as an offline retry', async () => {
    campaigns.findOne.mockReturnValue(
      sessionQuery({
        _id: 'campaign-1',
        status: 'in_progress',
        blockIds: ['BLOCK-001'],
      }),
    );

    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    censusRows.findOne.mockReturnValue(sessionQuery(null));

    const duplicateError: any = new Error(
      'E11000 duplicate key error: census row block and row index',
    );
    duplicateError.code = 11000;
    duplicateError.keyPattern = {
      organizationId: 1,
      campaignId: 1,
      blockId: 1,
      rowCode: 1,
    };

    censusRows.create.mockRejectedValue(duplicateError);

    await expect(
      service.createCensusRow(
        {
          campaignId: 'campaign-1',
          blockId: 'BLOCK-001',
          rowCode: 'ROW-001',
          originalPositions: 10,
          livingHealthy: 8,
          deadStanding: 2,
          surveyDate: '2026-12-01',
          clientSubmissionId: 'offline-001',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toBe(duplicateError);

    expect(censusRows.findOne).toHaveBeenCalledTimes(1);
  });
  it('rejects reuse of an offline submission ID with different counts', async () => {
    campaigns.findOne.mockReturnValue(
      sessionQuery({
        _id: 'campaign-1',
        status: 'planned',
        blockIds: ['BLOCK-001'],
      }),
    );

    const blockQuery: any = {
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    };
    plantations.exists.mockReturnValue(blockQuery);

    censusRows.findOne.mockReturnValue(
      sessionQuery({
        blockId: 'BLOCK-001',
        rowCode: 'ROW-001',
        originalPositions: 10,
        livingHealthy: 8,
        livingDamaged: 0,
        deadStanding: 2,
        deadFallen: 0,
        missingPositions: 0,
        harvestedPositions: 0,
        otherRemovedPositions: 0,
      }),
    );

    await expect(
      service.createCensusRow(
        {
          campaignId: 'campaign-1',
          blockId: 'BLOCK-001',
          rowCode: 'ROW-001',
          originalPositions: 10,
          livingHealthy: 7,
          deadStanding: 3,
          surveyDate: '2026-12-01',
          clientSubmissionId: 'offline-001',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects sample plots with only one coordinate', async () => {
    await expect(
      service.createSamplePlot(
        {
          blockId: 'BLOCK-001',
          plotCode: 'PLOT-001',
          areaM2: 100,
          latitude: 0.3,
          establishedDate: '2026-12-01',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(uow.run).not.toHaveBeenCalled();
  });

  it('rejects sample plot coordinates outside valid geographic bounds', async () => {
    await expect(
      service.createSamplePlot(
        {
          blockId: 'BLOCK-001',
          plotCode: 'PLOT-001',
          areaM2: 100,
          latitude: 95,
          longitude: 32,
          establishedDate: '2026-12-01',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects measurements where living trees exceed assessed trees', async () => {
    await expect(
      service.createPlotMeasurement(
        {
          plotId: 'plot-1',
          measurementDate: '2026-12-01',
          treesAssessed: 20,
          livingTrees: 21,
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(uow.run).not.toHaveBeenCalled();
  });

  it('rejects measurements dated before plot establishment', async () => {
    samplePlots.findOne.mockReturnValue(
      sessionQuery({
        _id: 'plot-1',
        blockId: 'BLOCK-001',
        plotCode: 'PLOT-001',
        establishedDate: new Date('2026-06-01'),
      }),
    );

    await expect(
      service.createPlotMeasurement(
        {
          plotId: 'plot-1',
          measurementDate: '2026-05-01',
          treesAssessed: 20,
          livingTrees: 18,
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(plotMeasurements.create).not.toHaveBeenCalled();
  });

  it('requires a valid actor email before creating records', async () => {
    await expect(
      service.createCohort(
        {
          blockId: 'BLOCK-001',
          cohortCode: 'COHORT-001',
          plantingDate: '2026-01-01',
          species: 'Eucalyptus',
          cloneOrProvenance: 'GU7',
          plantedTrees: 100,
        } as any,
        {},
        ctx,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(uow.run).not.toHaveBeenCalled();
  });

  it('propagates audit failures so the transaction can roll back', async () => {
    const blockQuery: any = {
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    };
    plantations.exists.mockReturnValue(blockQuery);

    cohorts.create.mockResolvedValue([
      { _id: 'cohort-1' },
    ]);

    audit.recordForTenant.mockRejectedValue(
      new Error('Audit unavailable'),
    );

    await expect(
      service.createCohort(
        {
          blockId: 'BLOCK-001',
          cohortCode: 'COHORT-001',
          plantingDate: '2026-01-01',
          species: 'Eucalyptus',
          cloneOrProvenance: 'GU7',
          plantedTrees: 100,
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow('Audit unavailable');

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: orgA,
        actorEmail: 'owner@example.com',
      }),
      'created',
      'planting_cohort',
      'cohort-1',
      expect.any(String),
      expect.any(Object),
      session,
    );
  });
});

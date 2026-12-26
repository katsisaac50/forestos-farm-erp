import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ForbiddenException,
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
  let plantationRows: any;
  let plantationRowSequences: any;
  let cohorts: any;
  let campaigns: any;
  let censusRows: any;
  let inventorySnapshots: any;
  let samplePlots: any;
  let plotMeasurements: any;
  let mortalityObservations: any;
  let replantingEvents: any;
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

  const makeReplantingDto = (overrides: any = {}) => ({
    eventCode: 'REPLANT-001',
    reason: 'gap_filling',
    ...overrides,
    newCohort: {
      blockId: 'BLOCK-001',
      cohortCode: 'COHORT-REPLANT-001',
      plantingDate: '2026-12-20',
      species: 'Eucalyptus',
      cloneOrProvenance: 'GU7',
      plantedTrees: 100,
      ...(overrides.newCohort ?? {}),
    },
  });
  const sessionQuery = (value: any) => {

    const q: any = {
      session: jest.fn(() => q),
      lean: jest.fn().mockResolvedValue(value),
    };
    return q;
  };

  beforeEach(() => {
    plantationRows = {
      find: jest.fn(),
      findOne: jest.fn(() => query(null)),
      create: jest.fn(),
    };

    plantationRowSequences = {
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 1 }),
      exists: jest.fn().mockResolvedValue({ _id: 'sequence' }),
      findOneAndUpdate: jest.fn(),
    };

    plantations = {
      exists: jest.fn(),
      find: jest.fn(),
    };

    cohorts = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
    };

    campaigns = {
      find: jest.fn(),
      findOne: jest.fn(),
      findOneAndUpdate: jest.fn(),
      create: jest.fn(),
    };

    censusRows = {
      find: jest.fn(),
      findOne: jest.fn(),
      findOneAndUpdate: jest.fn(),
      create: jest.fn(),
    };

    inventorySnapshots = {
      create: jest.fn().mockResolvedValue([]),
      find: jest.fn(),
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

    mortalityObservations = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
    };

    replantingEvents = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
    };

    audit = {
      recordForTenant: jest.fn().mockResolvedValue(undefined),
    };

    uow = {
      run: jest.fn(async (work: any) => work(session)),
    };

    service = new TreeInventoryService(
      plantationRows,
      plantationRowSequences,
      plantations,
      cohorts,
      campaigns,
      censusRows,
      inventorySnapshots,
      samplePlots,
      plotMeasurements,
      mortalityObservations,
      replantingEvents,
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
  it('scopes mortality listing to the resolved organisation', async () => {
    const rows = [{ _id: 'mortality-1' }];
    const q = query(rows);
    mortalityObservations.find.mockReturnValue(q);

    await expect(
      service.listMortalityObservations(ctx, {
        blockId: 'BLOCK-001',
        cohortId: 'cohort-1',
      }),
    ).resolves.toBe(rows);

    expect(mortalityObservations.find).toHaveBeenCalledWith({
      organizationId: orgA,
      blockId: 'BLOCK-001',
      cohortId: 'cohort-1',
    });
    expect(q.sort).toHaveBeenCalledWith({ observedDate: -1 });
  });

  it('rejects mortality observations for blocks outside the organisation', async () => {
    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue(null),
    });

    await expect(
      service.createMortalityObservation(
        {
          blockId: 'FOREIGN-BLOCK',
          observedDate: '2026-12-20',
          treesAffected: 3,
          condition: 'dead_standing',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(NotFoundException);

    expect(mortalityObservations.create).not.toHaveBeenCalled();
  });

  it('rejects a cohort that does not belong to the selected block', async () => {
    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });
    cohorts.findOne.mockReturnValue(sessionQuery(null));

    await expect(
      service.createMortalityObservation(
        {
          blockId: 'BLOCK-001',
          cohortId: 'foreign-cohort',
          observedDate: '2026-12-20',
          treesAffected: 3,
          condition: 'dead_standing',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(NotFoundException);

    expect(cohorts.findOne).toHaveBeenCalledWith({
      organizationId: orgA,
      _id: 'foreign-cohort',
      blockId: 'BLOCK-001',
    });
    expect(mortalityObservations.create).not.toHaveBeenCalled();
  });

  it('creates a mortality observation with trusted tenant and actor fields', async () => {
    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    const created = {
      _id: 'mortality-1',
      blockId: 'BLOCK-001',
      treesAffected: 4,
    };
    mortalityObservations.create.mockResolvedValue([created]);

    const result = await service.createMortalityObservation(
      {
        blockId: 'BLOCK-001',
        observedDate: '2026-12-20',
        treesAffected: 4,
        condition: 'dead_standing',
        organizationId: 'untrusted-org',
        createdBy: 'untrusted-user',
        recordedBy: 'untrusted-user',
      } as any,
      user,
      ctx,
    );

    expect(result).toBe(created);
    expect(mortalityObservations.create).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          organizationId: orgA,
          blockId: 'BLOCK-001',
          treesAffected: 4,
          condition: 'dead_standing',
          suspectedCause: 'unknown',
          verificationStatus: 'pending',
          recordedBy: ctx.userId,
          createdBy: ctx.userId,
        }),
      ],
      { session },
    );

    expect(audit.recordForTenant).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: orgA,
        actorEmail: 'owner@example.com',
      }),
      'created',
      'mortality_observation',
      'mortality-1',
      expect.any(String),
      expect.any(Object),
      session,
    );
  });

  it('returns an existing identical offline mortality submission', async () => {
    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    const existing = {
      _id: 'mortality-existing',
      blockId: 'BLOCK-001',
      cohortId: undefined,
      rowCode: 'ROW-001',
      observedDate: new Date('2026-12-20'),
      treesAffected: 3,
      condition: 'dead_fallen',
      suspectedCause: 'fire',
      evidenceRefs: ['photo-1'],
      notes: 'Observed during inspection',
    };

    mortalityObservations.findOne.mockReturnValue(
      sessionQuery(existing),
    );

    const result = await service.createMortalityObservation(
      {
        blockId: 'BLOCK-001',
        rowCode: 'ROW-001',
        observedDate: '2026-12-20',
        treesAffected: 3,
        condition: 'dead_fallen',
        suspectedCause: 'fire',
        evidenceRefs: ['photo-1'],
        notes: 'Observed during inspection',
        clientSubmissionId: 'mortality-offline-001',
      } as any,
      user,
      ctx,
    );

    expect(result).toBe(existing);
    expect(mortalityObservations.create).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('rejects reuse of a mortality submission ID with different data', async () => {
    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    mortalityObservations.findOne.mockReturnValue(
      sessionQuery({
        _id: 'mortality-existing',
        blockId: 'BLOCK-001',
        observedDate: new Date('2026-12-20'),
        treesAffected: 3,
        condition: 'dead_standing',
        suspectedCause: 'unknown',
        evidenceRefs: [],
      }),
    );

    await expect(
      service.createMortalityObservation(
        {
          blockId: 'BLOCK-001',
          observedDate: '2026-12-20',
          treesAffected: 5,
          condition: 'dead_standing',
          clientSubmissionId: 'mortality-offline-002',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(ConflictException);

    expect(mortalityObservations.create).not.toHaveBeenCalled();
  });

  it('returns the existing record after a concurrent identical offline mortality submission', async () => {
    const existing = {
      _id: 'existing-mortality',
      blockId: 'BLOCK-001',
      observedDate: new Date('2026-12-01'),
      treesAffected: 2,
      condition: 'dead_standing',
      suspectedCause: 'unknown',
      evidenceRefs: [],
      notes: 'North row mortality',
    };

    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    mortalityObservations.findOne
      .mockReturnValueOnce(sessionQuery(null))
      .mockReturnValueOnce(query(existing));

    const duplicateError: any = new Error(
      'E11000 duplicate key error: uniq_mortality_offline_submission',
    );
    duplicateError.code = 11000;
    duplicateError.keyPattern = {
      organizationId: 1,
      blockId: 1,
      clientSubmissionId: 1,
    };

    mortalityObservations.create.mockRejectedValue(duplicateError);

    const result = await service.createMortalityObservation(
      {
        blockId: 'BLOCK-001',
        observedDate: '2026-12-01',
        treesAffected: 2,
        condition: 'dead_standing',
        clientSubmissionId: 'mortality-offline-001',
        notes: 'North row mortality',
      } as any,
      user,
      ctx,
    );

    expect(result).toBe(existing);
    expect(mortalityObservations.findOne).toHaveBeenCalledTimes(2);
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });
  it('rejects a conflicting payload after a concurrent mortality submission', async () => {
    const existing = {
      _id: 'existing-mortality',
      blockId: 'BLOCK-001',
      observedDate: new Date('2026-12-01'),
      treesAffected: 3,
      condition: 'dead_standing',
      suspectedCause: 'unknown',
      evidenceRefs: [],
      notes: 'North row mortality',
    };

    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    mortalityObservations.findOne
      .mockReturnValueOnce(sessionQuery(null))
      .mockReturnValueOnce(query(existing));

    const duplicateError: any = new Error(
      'E11000 duplicate key error: uniq_mortality_offline_submission',
    );
    duplicateError.code = 11000;
    duplicateError.keyPattern = {
      organizationId: 1,
      blockId: 1,
      clientSubmissionId: 1,
    };

    mortalityObservations.create.mockRejectedValue(duplicateError);

    await expect(
      service.createMortalityObservation(
        {
          blockId: 'BLOCK-001',
          observedDate: '2026-12-01',
          treesAffected: 2,
          condition: 'dead_standing',
          clientSubmissionId: 'mortality-offline-001',
          notes: 'North row mortality',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(ConflictException);

    expect(mortalityObservations.findOne).toHaveBeenCalledTimes(2);
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('does not treat an unrelated unique-index error as a mortality offline retry', async () => {
    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    mortalityObservations.findOne.mockReturnValue(sessionQuery(null));

    const duplicateError: any = new Error(
      'E11000 duplicate key error: unrelated mortality index',
    );
    duplicateError.code = 11000;
    duplicateError.keyPattern = {
      organizationId: 1,
      blockId: 1,
      rowCode: 1,
    };

    mortalityObservations.create.mockRejectedValue(duplicateError);

    await expect(
      service.createMortalityObservation(
        {
          blockId: 'BLOCK-001',
          observedDate: '2026-12-01',
          treesAffected: 2,
          condition: 'dead_standing',
          clientSubmissionId: 'mortality-offline-001',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toBe(duplicateError);

    expect(mortalityObservations.findOne).toHaveBeenCalledTimes(1);
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });
  it('propagates mortality audit failures so the transaction can roll back', async () => {
    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    mortalityObservations.create.mockResolvedValue([
      { _id: 'mortality-audit-failure' },
    ]);
    audit.recordForTenant.mockRejectedValue(
      new Error('Audit unavailable'),
    );

    await expect(
      service.createMortalityObservation(
        {
          blockId: 'BLOCK-001',
          observedDate: '2026-12-20',
          treesAffected: 2,
          condition: 'dead_fallen',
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
      'mortality_observation',
      'mortality-audit-failure',
      expect.any(String),
      expect.any(Object),
      session,
    );
  });
  describe('replanting event workflows', () => {
    it('lists replanting events within the tenant and applies filters', async () => {
      const rows = [{ _id: 'event-1' }];
      const q = query(rows);
      replantingEvents.find.mockReturnValue(q);

      await expect(
        service.listReplantingEvents(ctx, {
          blockId: 'BLOCK-001',
          status: 'submitted',
        }),
      ).resolves.toBe(rows);

      expect(replantingEvents.find).toHaveBeenCalledWith({
        organizationId: orgA,
        blockId: 'BLOCK-001',
        status: 'submitted',
      });
      expect(q.sort).toHaveBeenCalledWith({
        plantingDate: -1,
        createdAt: -1,
      });
    });

    it('rejects an invalid replanting status filter', () => {
      expect(() =>
        service.listReplantingEvents(ctx, { status: 'unknown' }),
      ).toThrow(BadRequestException);

      expect(replantingEvents.find).not.toHaveBeenCalled();
    });

    it('requires a mortality observation for mortality replacement', async () => {
      await expect(
        service.createReplantingEvent(
          makeReplantingDto({ reason: 'mortality_replacement' }),
          user,
          ctx,
        ),
      ).rejects.toThrow(
        'A mortality observation is required for mortality replacement',
      );

      expect(uow.run).not.toHaveBeenCalled();
      expect(cohorts.create).not.toHaveBeenCalled();
    });

    it('rejects a source cohort outside the selected organisation and block', async () => {
      plantations.exists.mockReturnValue({
        session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
      });
      cohorts.findOne.mockReturnValue(sessionQuery(null));

      await expect(
        service.createReplantingEvent(
          makeReplantingDto({
            sourceCohortId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
          }),
          user,
          ctx,
        ),
      ).rejects.toThrow(NotFoundException);

      expect(cohorts.create).not.toHaveBeenCalled();
      expect(replantingEvents.create).not.toHaveBeenCalled();
      expect(audit.recordForTenant).not.toHaveBeenCalled();
    });

    it('rejects a mortality observation outside the selected organisation and block', async () => {
      plantations.exists.mockReturnValue({
        session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
      });
      mortalityObservations.findOne.mockReturnValue(sessionQuery(null));

      await expect(
        service.createReplantingEvent(
          makeReplantingDto({
            reason: 'mortality_replacement',
            mortalityObservationId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
          }),
          user,
          ctx,
        ),
      ).rejects.toThrow(NotFoundException);

      expect(cohorts.create).not.toHaveBeenCalled();
      expect(replantingEvents.create).not.toHaveBeenCalled();
      expect(audit.recordForTenant).not.toHaveBeenCalled();
    });

    it('creates a new cohort and submitted replanting event with two audit records', async () => {
      plantations.exists.mockReturnValue({
        session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
      });

      const cohort = {
        _id: 'new-cohort-1',
        blockId: 'BLOCK-001',
        cohortCode: 'COHORT-REPLANT-001',
      };
      const event = {
        _id: 'replant-event-1',
        newCohortId: cohort._id,
        status: 'submitted',
      };

      cohorts.create.mockResolvedValue([cohort]);
      replantingEvents.create.mockResolvedValue([event]);

      const result = await service.createReplantingEvent(
        makeReplantingDto(),
        user,
        ctx,
      );

      expect(result).toEqual({ event, cohort });

      expect(cohorts.create).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            organizationId: orgA,
            blockId: 'BLOCK-001',
            cohortCode: 'COHORT-REPLANT-001',
            plantedTrees: 100,
            status: 'active',
            createdBy: ctx.userId,
          }),
        ],
        { session },
      );

      expect(replantingEvents.create).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            organizationId: orgA,
            blockId: 'BLOCK-001',
            eventCode: 'REPLANT-001',
            newCohortId: cohort._id,
            reason: 'gap_filling',
            status: 'submitted',
            recordedBy: ctx.userId,
            createdBy: ctx.userId,
          }),
        ],
        { session },
      );

      expect(audit.recordForTenant).toHaveBeenCalledTimes(2);
      expect(audit.recordForTenant).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          tenantId: orgA,
          actorEmail: 'owner@example.com',
        }),
        'created',
        'planting_cohort',
        cohort._id,
        expect.any(String),
        expect.any(Object),
        session,
      );
      expect(audit.recordForTenant).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          tenantId: orgA,
          actorEmail: 'owner@example.com',
        }),
        'created',
        'replanting_event',
        event._id,
        expect.any(String),
        expect.any(Object),
        session,
      );
    });

    it('returns an existing identical offline replanting submission without creating duplicates', async () => {
      const dto = makeReplantingDto({
        clientSubmissionId: 'replant-offline-001',
      });

      const event = {
        _id: 'existing-event',
        blockId: 'BLOCK-001',
        eventCode: 'REPLANT-001',
        newCohortId: 'existing-cohort',
        reason: 'gap_filling',
        plantingDate: new Date('2026-12-20'),
      };

      const cohort = {
        _id: 'existing-cohort',
        blockId: 'BLOCK-001',
        cohortCode: 'COHORT-REPLANT-001',
        plantingDate: new Date('2026-12-20'),
        species: 'Eucalyptus',
        cloneOrProvenance: 'GU7',
        plantedTrees: 100,
      };

      plantations.exists.mockReturnValue({
        session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
      });
      replantingEvents.findOne.mockReturnValue(sessionQuery(event));
      cohorts.findOne.mockReturnValue(sessionQuery(cohort));

      await expect(
        service.createReplantingEvent(dto, user, ctx),
      ).resolves.toEqual({ event, cohort });

      expect(cohorts.create).not.toHaveBeenCalled();
      expect(replantingEvents.create).not.toHaveBeenCalled();
      expect(audit.recordForTenant).not.toHaveBeenCalled();
    });

    it('rejects reuse of an offline replanting ID with changed cohort data', async () => {
      const dto = makeReplantingDto({
        clientSubmissionId: 'replant-offline-002',
      });

      const event = {
        _id: 'existing-event',
        blockId: 'BLOCK-001',
        eventCode: 'REPLANT-001',
        newCohortId: 'existing-cohort',
        reason: 'gap_filling',
        plantingDate: new Date('2026-12-20'),
      };

      const cohort = {
        _id: 'existing-cohort',
        blockId: 'BLOCK-001',
        cohortCode: 'COHORT-REPLANT-001',
        plantingDate: new Date('2026-12-20'),
        species: 'Eucalyptus',
        cloneOrProvenance: 'GU7',
        plantedTrees: 99,
      };

      plantations.exists.mockReturnValue({
        session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
      });
      replantingEvents.findOne.mockReturnValue(sessionQuery(event));
      cohorts.findOne.mockReturnValue(sessionQuery(cohort));

      await expect(
        service.createReplantingEvent(dto, user, ctx),
      ).rejects.toThrow(ConflictException);

      expect(cohorts.create).not.toHaveBeenCalled();
      expect(replantingEvents.create).not.toHaveBeenCalled();
      expect(audit.recordForTenant).not.toHaveBeenCalled();
    });

    it('converts a duplicate replanting event code into a conflict', async () => {
      plantations.exists.mockReturnValue({
        session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
      });

      cohorts.create.mockResolvedValue([{ _id: 'new-cohort-2' }]);

      const duplicateError: any = new Error('Duplicate event code');
      duplicateError.code = 11000;
      duplicateError.keyPattern = {
        organizationId: 1,
        eventCode: 1,
      };

      replantingEvents.create.mockRejectedValue(duplicateError);

      await expect(
        service.createReplantingEvent(makeReplantingDto(), user, ctx),
      ).rejects.toThrow(ConflictException);

      expect(audit.recordForTenant).not.toHaveBeenCalled();
    });

    it('propagates audit failure so cohort and event creation can roll back together', async () => {
      plantations.exists.mockReturnValue({
        session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
      });

      cohorts.create.mockResolvedValue([{ _id: 'new-cohort-3' }]);
      replantingEvents.create.mockResolvedValue([{ _id: 'event-3' }]);

      audit.recordForTenant
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('Audit unavailable'));

      await expect(
        service.createReplantingEvent(makeReplantingDto(), user, ctx),
      ).rejects.toThrow('Audit unavailable');

      expect(cohorts.create).toHaveBeenCalledTimes(1);
      expect(replantingEvents.create).toHaveBeenCalledTimes(1);
      expect(audit.recordForTenant).toHaveBeenCalledTimes(2);
    });
  });
  it('handles a concurrent identical offline replanting submission without duplicating records', async () => {
    const event = {
      _id: 'concurrent-event',
      blockId: 'BLOCK-001',
      eventCode: 'REPLANT-001',
      newCohortId: 'concurrent-cohort',
      reason: 'gap_filling',
      plantingDate: new Date('2026-12-20'),
    };

    const cohort = {
      _id: 'concurrent-cohort',
      blockId: 'BLOCK-001',
      cohortCode: 'COHORT-REPLANT-001',
      plantingDate: new Date('2026-12-20'),
      species: 'Eucalyptus',
      cloneOrProvenance: 'GU7',
      plantedTrees: 100,
    };

    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    replantingEvents.findOne
      .mockReturnValueOnce(sessionQuery(null))
      .mockReturnValueOnce(query(event));

    cohorts.findOne.mockReturnValue(query(cohort));
    cohorts.create.mockResolvedValue([{ _id: 'temporary-cohort' }]);

    const duplicateError: any = new Error('Concurrent offline submission');
    duplicateError.code = 11000;
    duplicateError.keyPattern = {
      organizationId: 1,
      blockId: 1,
      clientSubmissionId: 1,
    };

    replantingEvents.create.mockRejectedValue(duplicateError);

    await expect(
      service.createReplantingEvent(
        makeReplantingDto({
          clientSubmissionId: 'replant-concurrent-001',
        }),
        user,
        ctx,
      ),
    ).resolves.toEqual({ event, cohort });

    expect(replantingEvents.findOne).toHaveBeenCalledTimes(2);
    expect(cohorts.create).toHaveBeenCalledTimes(1);
    expect(replantingEvents.create).toHaveBeenCalledTimes(1);
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('rejects a conflicting concurrent offline replanting submission', async () => {
    const event = {
      _id: 'concurrent-event',
      blockId: 'BLOCK-001',
      eventCode: 'REPLANT-001',
      newCohortId: 'concurrent-cohort',
      reason: 'gap_filling',
      plantingDate: new Date('2026-12-20'),
    };

    const cohort = {
      _id: 'concurrent-cohort',
      blockId: 'BLOCK-001',
      cohortCode: 'COHORT-REPLANT-001',
      plantingDate: new Date('2026-12-20'),
      species: 'Eucalyptus',
      cloneOrProvenance: 'GU7',
      plantedTrees: 99,
    };

    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    replantingEvents.findOne
      .mockReturnValueOnce(sessionQuery(null))
      .mockReturnValueOnce(query(event));

    cohorts.findOne.mockReturnValue(query(cohort));
    cohorts.create.mockResolvedValue([{ _id: 'temporary-cohort' }]);

    const duplicateError: any = new Error('Concurrent offline submission');
    duplicateError.code = 11000;
    duplicateError.keyPattern = {
      organizationId: 1,
      blockId: 1,
      clientSubmissionId: 1,
    };

    replantingEvents.create.mockRejectedValue(duplicateError);

    await expect(
      service.createReplantingEvent(
        makeReplantingDto({
          clientSubmissionId: 'replant-concurrent-002',
        }),
        user,
        ctx,
      ),
    ).rejects.toThrow(ConflictException);

    expect(replantingEvents.findOne).toHaveBeenCalledTimes(2);
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('does not treat an unrelated unique-index error as an offline replanting retry', async () => {
    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    replantingEvents.findOne.mockReturnValue(sessionQuery(null));
    cohorts.create.mockResolvedValue([{ _id: 'new-cohort' }]);

    const duplicateError: any = new Error('Unrelated unique-index collision');
    duplicateError.code = 11000;
    duplicateError.keyPattern = {
      organizationId: 1,
      blockId: 1,
      plantingDate: 1,
    };

    replantingEvents.create.mockRejectedValue(duplicateError);

    await expect(
      service.createReplantingEvent(
        makeReplantingDto({
          clientSubmissionId: 'replant-offline-003',
        }),
        user,
        ctx,
      ),
    ).rejects.toBe(duplicateError);

    expect(replantingEvents.findOne).toHaveBeenCalledTimes(1);
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('converts a duplicate planting cohort code into a conflict', async () => {
    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'block-1' }),
    });

    const duplicateError: any = new Error('Duplicate cohort code');
    duplicateError.code = 11000;
    duplicateError.keyPattern = {
      organizationId: 1,
      blockId: 1,
      cohortCode: 1,
    };

    cohorts.create.mockRejectedValue(duplicateError);

    await expect(
      service.createReplantingEvent(makeReplantingDto(), user, ctx),
    ).rejects.toThrow(ConflictException);

    expect(replantingEvents.create).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  // TI-06F: tenant-scoped list regression tests

  it('scopes campaign listing to the resolved organisation', async () => {
    const rows = [{ _id: 'campaign-1' }];
    const q = query(rows);
    campaigns.find.mockReturnValue(q);

    await expect(service.listCampaigns(ctx)).resolves.toBe(rows);

    expect(campaigns.find).toHaveBeenCalledWith({
      organizationId: orgA,
    });
    expect(q.sort).toHaveBeenCalledWith({
      censusDate: -1,
      campaignCode: 1,
    });
  });

  it('combines census campaign filtering with the tenant boundary', async () => {
    const rows = [{ _id: 'census-row-1' }];
    const q = query(rows);
    censusRows.find.mockReturnValue(q);

    await expect(
      service.listCensusRows(ctx, 'campaign-1'),
    ).resolves.toBe(rows);

    expect(censusRows.find).toHaveBeenCalledWith({
      organizationId: orgA,
      campaignId: 'campaign-1',
    });
  });

  it('combines sample plot block filtering with the tenant boundary', async () => {
    const rows = [{ _id: 'plot-1' }];
    const q = query(rows);
    samplePlots.find.mockReturnValue(q);

    await expect(
      service.listSamplePlots(ctx, 'BLOCK-001'),
    ).resolves.toBe(rows);

    expect(samplePlots.find).toHaveBeenCalledWith({
      organizationId: orgA,
      blockId: 'BLOCK-001',
    });
  });

  it('combines plot measurement filtering with the tenant boundary', async () => {
    const rows = [{ _id: 'measurement-1' }];
    const q = query(rows);
    plotMeasurements.find.mockReturnValue(q);

    await expect(
      service.listPlotMeasurements(ctx, 'plot-1'),
    ).resolves.toBe(rows);

    expect(plotMeasurements.find).toHaveBeenCalledWith({
      organizationId: orgA,
      plotId: 'plot-1',
    });
  });

  it('rejects census rows referencing a campaign outside the organisation', async () => {
    campaigns.findOne.mockReturnValue(sessionQuery(null));

    await expect(
      service.createCensusRow(
        {
          campaignId: 'foreign-campaign',
          blockId: 'BLOCK-001',
          rowCode: 'ROW-FOREIGN-001',
          originalPositions: 10,
          livingHealthy: 8,
          deadStanding: 2,
          surveyDate: '2026-12-01',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(NotFoundException);

    expect(campaigns.findOne).toHaveBeenCalledWith({
      organizationId: orgA,
      _id: 'foreign-campaign',
    });
    expect(censusRows.create).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('rejects plot measurements referencing a sample plot outside the organisation', async () => {
    samplePlots.findOne.mockReturnValue(sessionQuery(null));

    await expect(
      service.createPlotMeasurement(
        {
          plotId: 'foreign-plot',
          measurementDate: '2026-12-01',
          treesAssessed: 20,
          livingTrees: 18,
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(NotFoundException);

    expect(samplePlots.findOne).toHaveBeenCalledWith({
      organizationId: orgA,
      _id: 'foreign-plot',
      active: true,
    });
    expect(plotMeasurements.create).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

    const rowId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const surveyorId = '222222222222222222222222';
  const reviewerContext = {
    ...ctx,
    userId: '333333333333333333333333',
  };

  const pendingRow = {
    _id: rowId,
    organizationId: orgA,
    campaignId: '444444444444444444444444',
    blockId: 'BLOCK-001',
    rowCode: 'ROW-001',
    surveyorId,
    verificationStatus: 'pending',
  };

    it('verifies a pending census row and records an audit event', async () => {
      const reviewedRow = {
        ...pendingRow,
        verificationStatus: 'verified',
        verifiedBy: reviewerContext.userId,
        verifiedAt: new Date(),
      };

      censusRows.findOne.mockReturnValue(
        sessionQuery(pendingRow),
      );

      censusRows.findOneAndUpdate.mockReturnValue(
        sessionQuery(reviewedRow),
      );

      const result = await service.verifyCensusRow(
        rowId,
        user,
        reviewerContext,
      );

      expect(result).toBe(reviewedRow);

      expect(censusRows.findOne).toHaveBeenCalledWith({
        organizationId: orgA,
        _id: rowId,
      });

      expect(censusRows.findOneAndUpdate).toHaveBeenCalledWith(
        {
          organizationId: orgA,
          _id: rowId,
          verificationStatus: 'pending',
        },
        {
          $set: expect.objectContaining({
            verificationStatus: 'verified',
            verifiedBy: reviewerContext.userId,
            verifiedAt: expect.any(Date),
          }),
        },
        {
          new: true,
          runValidators: true,
        },
      );

      expect(audit.recordForTenant).toHaveBeenCalledWith(
        {
          tenantId: orgA,
          actorEmail: 'owner@example.com',
        },
        'verified',
        'census_row',
        rowId,
        expect.stringContaining('Verified census row'),
        expect.objectContaining({
          verificationStatus: 'verified',
        }),
        session,
      );
    });

    it('rejects a pending census row and records the reason', async () => {
      const reviewedRow = {
        ...pendingRow,
        verificationStatus: 'rejected',
        rejectedBy: reviewerContext.userId,
        rejectedAt: new Date(),
        rejectionReason: 'Incorrect tree count',
      };

      censusRows.findOne.mockReturnValue(
        sessionQuery(pendingRow),
      );

      censusRows.findOneAndUpdate.mockReturnValue(
        sessionQuery(reviewedRow),
      );

      const result = await service.rejectCensusRow(
        rowId,
        '  Incorrect tree count  ',
        user,
        reviewerContext,
      );

      expect(result).toBe(reviewedRow);

      expect(censusRows.findOneAndUpdate).toHaveBeenCalledWith(
        {
          organizationId: orgA,
          _id: rowId,
          verificationStatus: 'pending',
        },
        {
          $set: expect.objectContaining({
            verificationStatus: 'rejected',
            rejectedBy: reviewerContext.userId,
            rejectionReason: 'Incorrect tree count',
          }),
        },
        {
          new: true,
          runValidators: true,
        },
      );

      expect(audit.recordForTenant).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: orgA,
          actorEmail: 'owner@example.com',
        }),
        'rejected',
        'census_row',
        rowId,
        expect.stringContaining('Rejected census row'),
        expect.objectContaining({
          verificationStatus: 'rejected',
          rejectionReason: 'Incorrect tree count',
        }),
        session,
      );
    });

    it('does not allow a surveyor to review their own census row', async () => {
      censusRows.findOne.mockReturnValue(
        sessionQuery({
          ...pendingRow,
          surveyorId: reviewerContext.userId,
        }),
      );

      await expect(
        service.verifyCensusRow(
          rowId,
          user,
          reviewerContext,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(censusRows.findOneAndUpdate).not.toHaveBeenCalled();
      expect(audit.recordForTenant).not.toHaveBeenCalled();
    });

    it('does not allow rejection without a reason', async () => {
      await expect(
        service.rejectCensusRow(
          rowId,
          '   ',
          user,
          reviewerContext,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(uow.run).not.toHaveBeenCalled();
    });

    it('rejects invalid census row IDs', async () => {
      await expect(
        service.verifyCensusRow(
          'invalid-id',
          user,
          reviewerContext,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(uow.run).not.toHaveBeenCalled();
    });

    it('does not expose census rows outside the organisation', async () => {
      censusRows.findOne.mockReturnValue(
        sessionQuery(null),
      );

      await expect(
        service.verifyCensusRow(
          rowId,
          user,
          reviewerContext,
        ),
      ).rejects.toThrow(NotFoundException);

      expect(censusRows.findOne).toHaveBeenCalledWith({
        organizationId: orgA,
        _id: rowId,
      });

      expect(censusRows.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('does not overwrite a row that has already been reviewed', async () => {
      censusRows.findOne.mockReturnValue(
        sessionQuery({
          ...pendingRow,
          verificationStatus: 'rejected',
        }),
      );

      await expect(
        service.verifyCensusRow(
          rowId,
          user,
          reviewerContext,
        ),
      ).rejects.toThrow(ConflictException);

      expect(censusRows.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('handles a concurrent review conflict', async () => {
      censusRows.findOne.mockReturnValue(
        sessionQuery(pendingRow),
      );

      censusRows.findOneAndUpdate.mockReturnValue(
        sessionQuery(null),
      );

      await expect(
        service.verifyCensusRow(
          rowId,
          user,
          reviewerContext,
        ),
      ).rejects.toThrow(ConflictException);

      expect(audit.recordForTenant).not.toHaveBeenCalled();
    });

    it('does not allow rejection reasons longer than 2000 characters', async () => {
    await expect(
      service.rejectCensusRow(
        rowId,
        'x'.repeat(2001),
        user,
        reviewerContext,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(uow.run).not.toHaveBeenCalled();
  });
    describe('census campaign lifecycle', () => {
    const campaignId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const submitterId = '222222222222222222222222';
    const reviewerContext = {
      ...ctx,
      userId: '333333333333333333333333',
    };

    const campaign = {
      _id: campaignId,
      organizationId: orgA,
      campaignCode: 'CAMP-001',
      campaignName: 'December census',
      blockIds: ['BLOCK-001', 'BLOCK-002'],
      status: 'planned',
      submittedBy: submitterId,
    };

    it('submits a campaign when every block has census row coverage', async () => {
      const updatedCampaign = {
        ...campaign,
        status: 'submitted',
        submittedBy: ctx.userId,
      };

      campaigns.findOne.mockReturnValue(
        sessionQuery(campaign),
      );

      censusRows.find.mockReturnValue(
        sessionQuery([
          { blockId: 'BLOCK-001' },
          { blockId: 'BLOCK-002' },
        ]),
      );

      campaigns.findOneAndUpdate.mockReturnValue(
        sessionQuery(updatedCampaign),
      );

      const result = await service.submitCampaign(
        campaignId,
        user,
        ctx,
      );

      expect(result).toBe(updatedCampaign);
      expect(campaigns.findOneAndUpdate).toHaveBeenCalled();
      expect(audit.recordForTenant).toHaveBeenCalled();

      expect(audit.recordForTenant.mock.calls[0][1]).toBe(
        'submitted',
      );
    });

    it('prevents submission when a campaign block has no census rows', async () => {
      campaigns.findOne.mockReturnValue(
        sessionQuery(campaign),
      );

      censusRows.find.mockReturnValue(
        sessionQuery([
          { blockId: 'BLOCK-001' },
        ]),
      );

      await expect(
        service.submitCampaign(campaignId, user, ctx),
      ).rejects.toThrow(BadRequestException);

      expect(campaigns.findOneAndUpdate).not.toHaveBeenCalled();
      expect(audit.recordForTenant).not.toHaveBeenCalled();
    });

    it('starts independent campaign review', async () => {
      const submittedCampaign = {
        ...campaign,
        status: 'submitted',
        submittedBy: submitterId,
      };

      const updatedCampaign = {
        ...submittedCampaign,
        status: 'under_review',
        reviewStartedBy: reviewerContext.userId,
      };

      campaigns.findOne.mockReturnValue(
        sessionQuery(submittedCampaign),
      );

      campaigns.findOneAndUpdate.mockReturnValue(
        sessionQuery(updatedCampaign),
      );

      const result = await service.startCampaignReview(
        campaignId,
        user,
        reviewerContext,
      );

      expect(result).toBe(updatedCampaign);
      expect(campaigns.findOneAndUpdate).toHaveBeenCalled();
      expect(audit.recordForTenant.mock.calls[0][1]).toBe(
        'review_started',
      );
    });

    it('prevents the campaign submitter from reviewing their own campaign', async () => {
      campaigns.findOne.mockReturnValue(
        sessionQuery({
          ...campaign,
          status: 'submitted',
          submittedBy: reviewerContext.userId,
        }),
      );

      await expect(
        service.startCampaignReview(
          campaignId,
          user,
          reviewerContext,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(campaigns.findOneAndUpdate).not.toHaveBeenCalled();
      expect(audit.recordForTenant).not.toHaveBeenCalled();
    });

    it('blocks campaign approval while census rows remain pending', async () => {
      campaigns.findOne.mockReturnValue(
        sessionQuery({
          ...campaign,
          status: 'under_review',
        }),
      );

      censusRows.find.mockReturnValue(
        sessionQuery([
          {
            blockId: 'BLOCK-001',
            verificationStatus: 'verified',
          },
          {
            blockId: 'BLOCK-002',
            verificationStatus: 'pending',
          },
        ]),
      );

      await expect(
        service.approveCampaign(
          campaignId,
          user,
          reviewerContext,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(campaigns.findOneAndUpdate).not.toHaveBeenCalled();
      expect(audit.recordForTenant).not.toHaveBeenCalled();
    });

    it('approves a campaign when all rows are reviewed and every block has verified coverage', async () => {
      const updatedCampaign = {
        ...campaign,
        status: 'approved',
        approvedBy: reviewerContext.userId,
        approvedAt: new Date(),
      };

      campaigns.findOne.mockReturnValue(
        sessionQuery({
          ...campaign,
          status: 'under_review',
          methodology: 'full_census',
          censusDate: new Date('2026-12-01T00:00:00.000Z'),
        }),
      );

      censusRows.find.mockReturnValue(
        sessionQuery([
          {
            _id: 'aaaaaaaaaaaaaaaaaaaaaaa1',
            blockId: 'BLOCK-001', rowCode: 'R-01',
            verificationStatus: 'verified',
            originalPositions: 10, livingHealthy: 7, livingDamaged: 1,
            deadStanding: 1, deadFallen: 0, missingPositions: 1,
            harvestedPositions: 0, otherRemovedPositions: 0,
          },
          {
            _id: 'aaaaaaaaaaaaaaaaaaaaaaa2',
            blockId: 'BLOCK-002', rowCode: 'R-01',
            verificationStatus: 'verified',
            originalPositions: 20, livingHealthy: 15, livingDamaged: 2,
            deadStanding: 1, deadFallen: 1, missingPositions: 1,
            harvestedPositions: 0, otherRemovedPositions: 0,
          },
        ]),
      );

      campaigns.findOneAndUpdate.mockReturnValue(
        sessionQuery(updatedCampaign),
      );

      const result = await service.approveCampaign(
        campaignId,
        user,
        reviewerContext,
      );

      expect(result).toBe(updatedCampaign);
      expect(campaigns.findOneAndUpdate).toHaveBeenCalled();
      expect(inventorySnapshots.create).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            blockId: 'BLOCK-001', originalPositions: 10, livingTrees: 8,
            survivalRatePercent: 80, methodology: 'full_census',
            verifiedRowCount: 1,
          }),
          expect.objectContaining({
            blockId: 'BLOCK-002', originalPositions: 20, livingTrees: 17,
            survivalRatePercent: 85, methodology: 'full_census',
            verifiedRowCount: 1,
          }),
        ]),
        { session },
      );
      expect(audit.recordForTenant.mock.calls[0][1]).toBe(
        'approved',
      );

    });

    it('excludes rejected rows from full-census snapshots and records their count', async () => {
      campaigns.findOne.mockReturnValue(sessionQuery({
        ...campaign, status: 'under_review', methodology: 'full_census',
        censusDate: new Date('2026-12-01T00:00:00.000Z'),
      }));
      censusRows.find.mockReturnValue(sessionQuery([
        { _id: 'aaaaaaaaaaaaaaaaaaaaaaa1', blockId: 'BLOCK-001', rowCode: 'R1', verificationStatus: 'verified', originalPositions: 5, livingHealthy: 4, livingDamaged: 0, deadStanding: 1, deadFallen: 0, missingPositions: 0, harvestedPositions: 0, otherRemovedPositions: 0 },
        { _id: 'aaaaaaaaaaaaaaaaaaaaaaa2', blockId: 'BLOCK-001', rowCode: 'R2', verificationStatus: 'rejected', originalPositions: 5, livingHealthy: 0, livingDamaged: 0, deadStanding: 0, deadFallen: 0, missingPositions: 5, harvestedPositions: 0, otherRemovedPositions: 0 },
        { _id: 'aaaaaaaaaaaaaaaaaaaaaaa3', blockId: 'BLOCK-002', rowCode: 'R1', verificationStatus: 'verified', originalPositions: 10, livingHealthy: 8, livingDamaged: 0, deadStanding: 1, deadFallen: 0, missingPositions: 1, harvestedPositions: 0, otherRemovedPositions: 0 },
      ]));
      campaigns.findOneAndUpdate.mockReturnValue(sessionQuery({ ...campaign, status: 'approved' }));

      await service.approveCampaign(campaignId, user, reviewerContext);

      const docs = inventorySnapshots.create.mock.calls[0][0];
      expect(docs.find((x: any) => x.blockId === 'BLOCK-001')).toEqual(expect.objectContaining({
        originalPositions: 5, livingTrees: 4, rejectedRowCount: 1, sourceRowCount: 2, verifiedRowCount: 1,
      }));
      expect(docs.find((x: any) => x.blockId === 'BLOCK-001').sourceRowIds).toEqual(['aaaaaaaaaaaaaaaaaaaaaaa1']);
    });

    it('does not generate whole-block snapshots for sample surveys', async () => {
      campaigns.findOne.mockReturnValue(sessionQuery({
        ...campaign, status: 'under_review', methodology: 'sample_survey',
      }));
      censusRows.find.mockReturnValue(sessionQuery([
        { blockId: 'BLOCK-001', verificationStatus: 'verified' },
        { blockId: 'BLOCK-002', verificationStatus: 'verified' },
      ]));
      campaigns.findOneAndUpdate.mockReturnValue(sessionQuery({ ...campaign, status: 'approved' }));

      await service.approveCampaign(campaignId, user, reviewerContext);

      expect(inventorySnapshots.create).not.toHaveBeenCalled();
    });

    it('rejects inconsistent verified census rows before snapshot creation', async () => {
      campaigns.findOne.mockReturnValue(sessionQuery({
        ...campaign, status: 'under_review', methodology: 'full_census',
      }));
      censusRows.find.mockReturnValue(sessionQuery([
        { blockId: 'BLOCK-001', rowCode: 'R1', verificationStatus: 'verified', originalPositions: 10, livingHealthy: 9, livingDamaged: 0, deadStanding: 0, deadFallen: 0, missingPositions: 0, harvestedPositions: 0, otherRemovedPositions: 0 },
        { blockId: 'BLOCK-002', rowCode: 'R1', verificationStatus: 'verified', originalPositions: 10, livingHealthy: 10, livingDamaged: 0, deadStanding: 0, deadFallen: 0, missingPositions: 0, harvestedPositions: 0, otherRemovedPositions: 0 },
      ]));

      await expect(service.approveCampaign(campaignId, user, reviewerContext))
        .rejects.toThrow(BadRequestException);
      expect(inventorySnapshots.create).not.toHaveBeenCalled();
      expect(campaigns.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('does not approve a campaign when snapshot persistence fails', async () => {
      campaigns.findOne.mockReturnValue(sessionQuery({
        ...campaign, status: 'under_review', methodology: 'full_census',
      }));
      censusRows.find.mockReturnValue(sessionQuery([
        { _id: 'aaaaaaaaaaaaaaaaaaaaaaa1', blockId: 'BLOCK-001', rowCode: 'R1', verificationStatus: 'verified', originalPositions: 1, livingHealthy: 1, livingDamaged: 0, deadStanding: 0, deadFallen: 0, missingPositions: 0, harvestedPositions: 0, otherRemovedPositions: 0 },
        { _id: 'aaaaaaaaaaaaaaaaaaaaaaa2', blockId: 'BLOCK-002', rowCode: 'R1', verificationStatus: 'verified', originalPositions: 1, livingHealthy: 1, livingDamaged: 0, deadStanding: 0, deadFallen: 0, missingPositions: 0, harvestedPositions: 0, otherRemovedPositions: 0 },
      ]));
      inventorySnapshots.create.mockRejectedValueOnce(new Error('duplicate snapshot key'));

      await expect(service.approveCampaign(campaignId, user, reviewerContext))
        .rejects.toThrow('duplicate snapshot key');
      expect(campaigns.findOneAndUpdate).not.toHaveBeenCalled();
      expect(audit.recordForTenant).not.toHaveBeenCalled();
    });

    it('rejects a submitted campaign and records a trimmed reason', async () => {
      const updatedCampaign = {
        ...campaign,
        status: 'rejected',
        rejectedBy: reviewerContext.userId,
        rejectionReason: 'Incorrect census figures',
      };

      campaigns.findOne.mockReturnValue(
        sessionQuery({
          ...campaign,
          status: 'submitted',
        }),
      );

      campaigns.findOneAndUpdate.mockReturnValue(
        sessionQuery(updatedCampaign),
      );

      const result = await service.rejectCampaign(
        campaignId,
        { reason: '  Incorrect census figures  ' },
        user,
        reviewerContext,
      );

      expect(result).toBe(updatedCampaign);
      expect(campaigns.findOneAndUpdate).toHaveBeenCalled();
      expect(audit.recordForTenant.mock.calls[0][1]).toBe(
        'rejected',
      );
    });

    it('handles a concurrent campaign transition conflict', async () => {
      campaigns.findOne.mockReturnValue(
        sessionQuery(campaign),
      );

      censusRows.find.mockReturnValue(
        sessionQuery([
          { blockId: 'BLOCK-001' },
          { blockId: 'BLOCK-002' },
        ]),
      );

      campaigns.findOneAndUpdate.mockReturnValue(
        sessionQuery(null),
      );

      await expect(
        service.submitCampaign(campaignId, user, ctx),
      ).rejects.toThrow(ConflictException);

      expect(audit.recordForTenant).not.toHaveBeenCalled();
    });
  });

  it('lists snapshots within the active tenant and applies block filters', async () => {
    const rows = [{ blockId: 'BLOCK-001' }];
    const q: any = {
      sort: jest.fn(() => q),
      lean: jest.fn().mockResolvedValue(rows),
    };
    inventorySnapshots.find.mockReturnValue(q);

    await expect(service.listInventorySnapshots(ctx, { blockId: 'BLOCK-001' })).resolves.toBe(rows);
    expect(inventorySnapshots.find).toHaveBeenCalledWith({
      organizationId: orgA,
      blockId: 'BLOCK-001',
    });
  });

  it('rejects invalid campaign filters for snapshot history', () => {
    expect(() => service.listInventorySnapshots(ctx, { campaignId: 'not-an-object-id' }))
      .toThrow(BadRequestException);
  });


  it('lists permanent plantation rows within the tenant and block', async () => {
    const rows = [{ rowCode: 'BLOCK-001-ROW-0001' }];
    const q: any = { sort: jest.fn(() => q), lean: jest.fn().mockResolvedValue(rows) };
    plantationRows.find.mockReturnValue(q);
    await expect(service.listPlantationRows(ctx, 'BLOCK-001', 'active')).resolves.toBe(rows);
    expect(plantationRows.find).toHaveBeenCalledWith({
      organizationId: orgA,
      blockId: 'BLOCK-001',
      status: 'active',
    });
  });


it('allocates a stable block-scoped row code, repairs a stale counter and records an audit event', async () => {
  const blockQuery: any = {
    session: jest.fn().mockResolvedValue({ _id: 'plantation' }),
  };
  plantations.exists.mockReturnValue(blockQuery);

  // Simulate an existing highest row at sequence 12.
  const highestRowQuery: any = {
    sort: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue({ sequenceNumber: 12 }),
  };
  plantationRows.findOne.mockReturnValue(highestRowQuery);

  // Simulate the atomic allocation returning sequence 13.
  const sequenceQuery: any = {
    session: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue({ lastNumber: 13 }),
  };
  plantationRowSequences.findOneAndUpdate.mockReturnValue(sequenceQuery);

  plantationRows.create.mockResolvedValue([{
    _id: 'row-13',
    blockId: 'BLOCK-001',
    rowCode: 'BLOCK-001-ROW-0013',
    sequenceNumber: 13,
  }]);

  const result = await service.createPlantationRow(
    { blockId: 'BLOCK-001' } as any,
    user,
    ctx,
  );

  expect(result.rowCode).toBe('BLOCK-001-ROW-0013');

  expect(plantationRows.findOne).toHaveBeenCalledWith(
    expect.objectContaining({
      organizationId: orgA,
      blockId: 'BLOCK-001',
    }),
  );

  expect(highestRowQuery.sort).toHaveBeenCalledWith({
    sequenceNumber: -1,
  });

  expect(highestRowQuery.select).toHaveBeenCalledWith({
    sequenceNumber: 1,
  });

  expect(plantationRowSequences.updateOne).toHaveBeenCalledWith(
    {
      organizationId: orgA,
      blockId: 'BLOCK-001',
    },
    {
      $max: {
        lastNumber: 12,
      },
      $setOnInsert: {
        organizationId: orgA,
        blockId: 'BLOCK-001',
      },
    },
    {
      upsert: true,
    },
  );

  expect(plantationRowSequences.findOneAndUpdate).toHaveBeenCalledWith(
    {
      organizationId: orgA,
      blockId: 'BLOCK-001',
    },
    {
      $inc: {
        lastNumber: 1,
      },
    },
    {
      new: true,
      upsert: false,
    },
  );

  expect(plantationRows.create).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          organizationId: orgA,
          blockId: 'BLOCK-001',
          rowCode: 'BLOCK-001-ROW-0013',
          sequenceNumber: 13,
        }),
      ],
      { session },
    );

    expect(audit.recordForTenant).toHaveBeenCalled();
  });


  it('rejects row registration for a block outside the tenant', async () => {
    const blockQuery: any = { session: jest.fn().mockResolvedValue(null) };
    plantations.exists.mockReturnValue(blockQuery);
    await expect(
      service.createPlantationRow({ blockId: 'FOREIGN-BLOCK' } as any, user, ctx),
    ).rejects.toThrow(NotFoundException);
    expect(plantationRows.create).not.toHaveBeenCalled();
    expect(plantationRowSequences.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('recovers sequence initialization after a concurrent duplicate-key upsert', async () => {
    const blockQuery: any = {
      session: jest.fn().mockResolvedValue({ _id: 'plantation' }),
    };
    plantations.exists.mockReturnValue(blockQuery);

    const highestRowQuery: any = {
      sort: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue({ sequenceNumber: 12 }),
    };
    plantationRows.findOne.mockReturnValue(highestRowQuery);

    const duplicateError: any = new Error('Concurrent sequence creation');
    duplicateError.code = 11000;

    plantationRowSequences.updateOne
      .mockRejectedValueOnce(duplicateError)
      .mockResolvedValueOnce({ matchedCount: 1 });

    plantationRowSequences.findOneAndUpdate.mockReturnValue({
      session: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue({ lastNumber: 13 }),
    });

    plantationRows.create.mockResolvedValue([{
      _id: 'row-13',
      blockId: 'BLOCK-001',
      rowCode: 'BLOCK-001-ROW-0013',
      sequenceNumber: 13,
    }]);

    const result = await service.createPlantationRow(
      { blockId: 'BLOCK-001' } as any,
      user,
      ctx,
    );

    expect(result.rowCode).toBe('BLOCK-001-ROW-0013');
    expect(plantationRowSequences.updateOne).toHaveBeenCalledTimes(2);

    expect(plantationRowSequences.updateOne).toHaveBeenLastCalledWith(
      {
        organizationId: orgA,
        blockId: 'BLOCK-001',
      },
      {
        $max: {
          lastNumber: 12,
        },
      },
      {
        upsert: false,
      },
    );
  });

  it('rejects a census entry when its registered plantation row is not accessible', async () => {
    const campaignId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const plantationRowId = 'bbbbbbbbbbbbbbbbbbbbbbbb';

    campaigns.findOne.mockReturnValue(sessionQuery({
      _id: campaignId,
      blockIds: ['BLOCK-001'],
      status: 'in_progress',
    }));

    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'plantation' }),
    });

    plantationRows.findOne.mockReturnValue(sessionQuery(null));

    await expect(
      service.createCensusRow(
        {
          campaignId,
          plantationRowId,
          blockId: 'BLOCK-001',
          originalPositions: 10,
          livingHealthy: 8,
          livingDamaged: 0,
          deadStanding: 1,
          deadFallen: 0,
          missingPositions: 1,
          harvestedPositions: 0,
          otherRemovedPositions: 0,
          surveyDate: '2026-12-26',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(NotFoundException);

    expect(plantationRows.findOne).toHaveBeenCalledWith({
      organizationId: orgA,
      _id: plantationRowId,
      blockId: 'BLOCK-001',
      status: 'active',
    });

    expect(censusRows.create).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });

  it('rejects a supplied census row code that differs from the registered row code', async () => {
    const campaignId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const plantationRowId = 'bbbbbbbbbbbbbbbbbbbbbbbb';

    campaigns.findOne.mockReturnValue(sessionQuery({
      _id: campaignId,
      blockIds: ['BLOCK-001'],
      status: 'in_progress',
    }));

    plantations.exists.mockReturnValue({
      session: jest.fn().mockResolvedValue({ _id: 'plantation' }),
    });

    plantationRows.findOne.mockReturnValue(sessionQuery({
      _id: plantationRowId,
      blockId: 'BLOCK-001',
      rowCode: 'BLOCK-001-ROW-0001',
      status: 'active',
    }));

    await expect(
      service.createCensusRow(
        {
          campaignId,
          plantationRowId,
          blockId: 'BLOCK-001',
          rowCode: 'BLOCK-001-ROW-9999',
          originalPositions: 10,
          livingHealthy: 8,
          livingDamaged: 0,
          deadStanding: 1,
          deadFallen: 0,
          missingPositions: 1,
          harvestedPositions: 0,
          otherRemovedPositions: 0,
          surveyDate: '2026-12-26',
        } as any,
        user,
        ctx,
      ),
    ).rejects.toThrow(ConflictException);

    expect(censusRows.create).not.toHaveBeenCalled();
    expect(audit.recordForTenant).not.toHaveBeenCalled();
  });
});

import { NotificationPoliciesService } from './notification-policies.service';
import { OrganizationContext } from '../organizations/organization-context';

describe('NotificationPoliciesService tenant-safe evaluation', () => {
  const orgA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const orgB = 'bbbbbbbbbbbbbbbbbbbbbbbb';

  const context = {
    organizationId: orgA,
    userId: '111111111111111111111111',
    roles: ['owner'],
  } as OrganizationContext;

  let policies: any;
  let incidents: any;
  let service: NotificationPoliciesService;

  beforeEach(() => {
    policies = {
      find: jest.fn(),
    };

    incidents = {
      find: jest.fn(),
      create: jest.fn(),
      updateOne: jest.fn(),
      findOneAndUpdate: jest.fn(),
    };

    service = new NotificationPoliciesService(
      policies as any,
      {} as any,
      incidents as any,
    );
  });

  it('requires a valid organization context before querying either model', async () => {
    await expect(
      service.evaluate(undefined as any),
    ).rejects.toThrow();

    expect(policies.find).not.toHaveBeenCalled();
    expect(incidents.find).not.toHaveBeenCalled();
  });

  it('loads enabled policy configuration globally', async () => {
    const policyQuery = {
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    };

    const incidentQuery = {
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    };

    policies.find.mockReturnValue(policyQuery);
    incidents.find.mockReturnValue(incidentQuery);

    await service.evaluate(context, 'owner@example.com', true);

    expect(policies.find).toHaveBeenCalledWith({ enabled: true });
    expect(policyQuery.sort).toHaveBeenCalledWith({
      severity: 1,
      policyKey: 1,
    });
  });

  it('scopes open incident evaluation to the canonical organization', async () => {
    const policyQuery = {
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    };

    const incidentQuery = {
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    };

    policies.find.mockReturnValue(policyQuery);
    incidents.find.mockReturnValue(incidentQuery);

    await service.evaluate(context, 'owner@example.com', true);

    expect(incidents.find).toHaveBeenCalledWith({
      organizationId: orgA,
      status: { $ne: 'closed' },
    });

    expect(incidentQuery.sort).toHaveBeenCalledWith({
      dueDate: 1,
      updatedAt: 1,
    });

    expect(incidentQuery.limit).toHaveBeenCalledWith(2000);
    expect(incidents.find).not.toHaveBeenCalledWith({
      status: { $ne: 'closed' },
    });
    expect(incidents.find).not.toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: orgB }),
    );
  });

  it('returns preview-only results and performs no notification writes', async () => {
    policies.find.mockReturnValue({
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    });

    incidents.find.mockReturnValue({
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    });

    const result = await service.evaluate(
      context,
      'owner@example.com',
      true,
    );

    expect(result).toMatchObject({
      actor: 'owner@example.com',
      dryRun: true,
      mode: 'preview_only',
      policiesEvaluated: 0,
      incidentsScanned: 0,
      matches: 0,
      results: [],
    });

    expect(result.notice).toContain('does not enqueue or send notifications');
    expect(incidents.create).not.toHaveBeenCalled();
    expect(incidents.updateOne).not.toHaveBeenCalled();
    expect(incidents.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
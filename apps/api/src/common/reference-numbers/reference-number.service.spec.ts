import { ReferenceNumberService } from './reference-number.service';

describe('ReferenceNumberService', () => {
  const organizationId = '65a000000000000000000001';
  let sequences: any;
  let organizations: any;
  let service: ReferenceNumberService;

  beforeEach(() => {
    sequences = {
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 1 }),
      findOneAndUpdate: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({ lastNumber: 7 }),
      }),
    };
    organizations = {
      findById: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({ slug: 'masulita-agroforestry' }),
        }),
      }),
    };
    service = new ReferenceNumberService(sequences, organizations);
  });

  it('creates a tenant-specific, year-based reference using an atomic increment', async () => {
    const result = await service.next(organizationId, 'workforce-task', 'WFT');
    const year = new Date().getUTCFullYear();

    expect(result).toBe(`WFT-MASULITA-AGROFORESTRY-${year}-000007`);
    expect(sequences.updateOne).toHaveBeenCalledWith(
      { organizationId, documentType: 'workforce-task', year },
      { $setOnInsert: expect.any(Object) },
      { upsert: true },
    );
    expect(sequences.findOneAndUpdate).toHaveBeenCalledWith(
      { organizationId, documentType: 'workforce-task', year },
      { $inc: { lastNumber: 1 } },
      { new: true, upsert: false },
    );
  });

  it('recovers when concurrent first requests race to create the sequence row', async () => {
    sequences.updateOne
      .mockRejectedValueOnce({ code: 11000 })
      .mockResolvedValueOnce({ matchedCount: 1 });

    await expect(service.next(organizationId, 'workforce-worker', 'WRK'))
      .resolves.toMatch(/^WRK-MASULITA-AGROFORESTRY-\d{4}-\d{6}$/);
    expect(sequences.updateOne).toHaveBeenCalledTimes(2);
    expect(sequences.updateOne).toHaveBeenLastCalledWith(
      { organizationId, documentType: 'workforce-worker', year: new Date().getUTCFullYear() },
      { $setOnInsert: { organizationId, documentType: 'workforce-worker', year: new Date().getUTCFullYear(), lastNumber: 0 } },
      { upsert: false },
    );
  });

  it('does not allocate a reference for an unknown organization', async () => {
    organizations.findById.mockReturnValue({
      select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
    });

    await expect(service.next(organizationId, 'workforce-worker', 'WRK'))
      .rejects.toThrow('Organization not found while generating a reference.');
    expect(sequences.updateOne).not.toHaveBeenCalled();
  });
});

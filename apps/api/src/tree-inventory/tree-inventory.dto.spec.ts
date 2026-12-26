import { validate } from 'class-validator';
import { CreateSamplePlotDto } from './tree-inventory.dto';

describe('CreateSamplePlotDto coordinate validation', () => {
  const validPayload = {
    blockId: 'BLK-001',
    plotCode: 'PLOT-001',
    areaM2: 100,
    establishedDate: '2026-12-26',
  };

  async function validateCoordinates(
    coordinates: Record<string, number>,
  ) {
    const dto = Object.assign(
      new CreateSamplePlotDto(),
      validPayload,
      coordinates,
    );

    return validate(dto);
  }

  it('accepts valid positive coordinates', async () => {
    const errors = await validateCoordinates({
      latitude: 0.35,
      longitude: 32.58,
    });

    expect(errors).toHaveLength(0);
  });

  it('accepts negative coordinates and zero', async () => {
    const errors = await validateCoordinates({
      latitude: -1.25,
      longitude: 0,
    });

    expect(errors).toHaveLength(0);
  });

  it('accepts the geographic boundary values', async () => {
    const errors = await validateCoordinates({
      latitude: -90,
      longitude: 180,
    });

    expect(errors).toHaveLength(0);
  });

  it('rejects latitude outside -90 to 90', async () => {
    const errors = await validateCoordinates({
      latitude: 90.01,
      longitude: 32.58,
    });

    expect(errors.some((error) => error.property === 'latitude')).toBe(true);
  });

  it('rejects longitude outside -180 to 180', async () => {
    const errors = await validateCoordinates({
      latitude: 0.35,
      longitude: -180.01,
    });

    expect(errors.some((error) => error.property === 'longitude')).toBe(true);
  });

  it('allows coordinates to be omitted', async () => {
    const errors = await validateCoordinates({});

    expect(errors).toHaveLength(0);
  });
});
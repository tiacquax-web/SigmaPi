import { describe, expect, it } from 'vitest';
import { Reservoir } from './entities/reservoir.entity.js';
import { ReservoirsService } from './reservoirs.service.js';

const base = { capacityLiters: 10000, heightCm: 200, minLevelPercent: 20, maxLevelPercent: 95, deviceId: 'd' } as Reservoir;
const t = new Date('2026-01-01T00:00:00Z');

describe('ReservoirsService.computeState', () => {
  it('usa level_percent quando disponível', () => {
    const s = ReservoirsService.computeState(base, [{ deviceId: 'd', metric: 'level_percent', value: 50, time: t, unit: '%' }]);
    expect(s).toEqual({ levelPercent: 50, volumeLiters: 5000, status: 'normal', measuredAt: t });
  });

  it('converte level_cm pela altura útil', () => {
    const s = ReservoirsService.computeState(base, [{ deviceId: 'd', metric: 'level_cm', value: 30, time: t, unit: 'cm' }]);
    expect(s.levelPercent).toBe(15);
    expect(s.status).toBe('low');
  });

  it('marca risco de transbordo acima do máximo', () => {
    const s = ReservoirsService.computeState(base, [{ deviceId: 'd', metric: 'level_percent', value: 99, time: t, unit: '%' }]);
    expect(s.status).toBe('high');
  });

  it('sem leitura fica desconhecido', () => {
    expect(ReservoirsService.computeState(base, []).status).toBe('unknown');
  });
});

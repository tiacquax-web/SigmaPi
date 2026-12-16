import { describe, expect, it } from 'vitest';
import { Reservoir } from './entities/reservoir.entity.js';
import { ReservoirsService } from './reservoirs.service.js';

const base = { capacityLiters: 10000, heightCm: 200, minLevelPercent: 20, maxLevelPercent: 95, deviceId: 'd' } as Reservoir;
const t = new Date('2026-01-01T00:00:00Z');

describe('ReservoirsService.computeState', () => {
  it('usa level_percent quando disponível', () => {
    const s = ReservoirsService.computeState(base, [{ deviceId: 'd', metric: 'level_percent', value: 50, time: t, unit: '%' }]);
    expect(s).toEqual({ levelPercent: 50, volumeLiters: 5000, status: 'normal', band: 'normal', measuredAt: t });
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

describe('Reservatório: faixas, ajustes e dados do provedor', () => {
  const r = (settings: Reservoir['settings']) => ({ ...base, minLevelPercent: 60, maxLevelPercent: 90, settings }) as Reservoir;
  const at = (v: number) => [{ deviceId: 'd', metric: 'level_percent', value: v, time: t, unit: '%' }];

  it('separa crítico de baixo e transbordo de alto', () => {
    const cfg = { criticalLevelPercent: 30, overflowLevelPercent: 95 };
    expect(ReservoirsService.computeState(r(cfg), at(20))).toMatchObject({ status: 'low', band: 'critical' });
    expect(ReservoirsService.computeState(r(cfg), at(50))).toMatchObject({ status: 'low', band: 'low' });
    expect(ReservoirsService.computeState(r(cfg), at(75))).toMatchObject({ status: 'normal', band: 'normal' });
    expect(ReservoirsService.computeState(r(cfg), at(92))).toMatchObject({ status: 'high', band: 'high' });
    expect(ReservoirsService.computeState(r(cfg), at(97))).toMatchObject({ status: 'high', band: 'overflow' });
  });

  it('soma a distância do sensor ao fundo', () => {
    const s = ReservoirsService.computeState(r({ sensorOffsetCm: 20 }), [{ deviceId: 'd', metric: 'level_cm', value: 80, time: t, unit: 'cm' }]);
    expect(s.levelPercent).toBe(50);
  });

  it('copia do provedor capacidade, altura, faixas e nomes', () => {
    const res = r({ syncFromProvider: true });
    ReservoirsService.applyProvider(res, {
      externalDeviceId: 'x',
      name: 'Porto Mare 1',
      capacityLiters: 180000,
      heightCm: 300,
      thresholds: { criticalPercent: 30, lowPercent: 55, highPercent: 88, overflowPercent: 95 },
      labels: { critical: 'CUIDADO CRÍTICO', low: null },
      fireReservePercent: null,
      create: true,
      sync: true,
    });
    expect(res).toMatchObject({ capacityLiters: 180000, heightCm: 300, minLevelPercent: 55, maxLevelPercent: 88 });
    expect(res.settings).toEqual({ syncFromProvider: true, criticalLevelPercent: 30, overflowLevelPercent: 95, fireReservePercent: null, labels: { critical: 'CUIDADO CRÍTICO' } });
  });
});

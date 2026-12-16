import { describe, expect, it } from 'vitest';
import { findings, vol } from './analysis';
import type { Analysis } from './types';

const base: Analysis = {
  generatedAt: '',
  period: { from: '', to: '', days: 30 },
  previousPeriod: { from: '', to: '' },
  scope: { condominiumId: null, utility: 'water', unit: 'm3' },
  kpis: { total: 120, previousTotal: 100, variationPercent: 20, dailyAverage: 4, perUnitDaily: 0.4, peakDay: null, cost: null, leakLossDaily: 0.2, metersTotal: 3, metersReporting: 3, mainMeters: 0 },
  forecast: { cycleStart: '', cycleEnd: '', billingDay: 1, toDate: 50, recentDailyAverage: 4, projected: 110, elapsedDays: 15, totalDays: 30 },
  daily: [],
  hourlyProfile: [],
  heatmap: [],
  nightFlow: [],
  hourlyWindow: { from: '', to: '' },
  ranking: [
    { meterId: '1', deviceId: '1', code: 'A', name: 'A', unitLabel: '101', unitId: null, condominiumId: null, condominium: null, total: 80, previous: 60, variationPercent: 33, share: 66, dailyAverage: 2.6, nightBase: 0.01, flags: ['vazamento', 'alto'] },
    { meterId: '2', deviceId: '2', code: 'B', name: 'B', unitLabel: '102', unitId: null, condominiumId: null, condominium: null, total: 20, previous: 20, variationPercent: 0, share: 17, dailyAverage: 0.6, nightBase: 0, flags: [] },
    { meterId: '3', deviceId: '3', code: 'C', name: 'C', unitLabel: '103', unitId: null, condominiumId: null, condominium: null, total: 20, previous: 20, variationPercent: 0, share: 17, dailyAverage: 0.6, nightBase: 0, flags: [] },
  ],
  condominiums: [],
  reservoirs: [],
};

describe('conclusões das análises', () => {
  it('vazamento vem primeiro e o aumento é apontado', () => {
    const f = findings(base);
    expect(f[0].tone).toBe('critical');
    expect(f[0].text).toContain('101');
    expect(f.some((x) => x.text.includes('subiu 20%'))).toBe(true);
    expect(f.some((x) => x.text.includes('4×'))).toBe(true);
  });
  it('volume em litros abaixo de 1 m³', () => {
    expect(vol(0.25, 'm3')).toBe('250 L');
    expect(vol(12.5, 'm3')).toBe('12,5 m³');
  });
});

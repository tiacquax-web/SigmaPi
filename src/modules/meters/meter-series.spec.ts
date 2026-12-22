import { describe, expect, it } from 'vitest';
import { buildSegments, segmentAt, SeriesSegment, SwapRow } from './meter-series.js';

const day = (d: number) => new Date(Date.UTC(2026, 11, d));
const swap = (p: Partial<SwapRow>): SwapRow => ({
  meterId: 'm1',
  replacedAt: day(10),
  oldDeviceId: 'velho',
  oldMultiplier: 1,
  newMultiplier: 1,
  oldFinalReading: 107,
  newInitialReading: 2,
  ...p,
});

/** Valor contínuo na escala do visor (× multiplicador atual), como as consultas de consumo usam. */
const dialAt = (segs: SeriesSegment[], device: string, at: Date, raw: number, kNow = 1) => {
  const s = segmentAt(segs, device, at)!;
  return (raw * s.scale + s.shift) * kNow;
};

describe('série contínua do medidor', () => {
  it('sem troca, usa as leituras do próprio dispositivo sem mexer no valor', () => {
    expect(buildSegments(['a', 'solto'], [{ meterId: 'm1', deviceId: 'a', multiplier: 0.001 }], [])).toMatchObject([
      { device: 'a', source: 'a', since: null, until: null, scale: 1, shift: 0, k: 0.001, mark: null },
      { device: 'solto', source: 'solto', scale: 1, shift: 0 },
    ]);
  });

  it('emenda o antigo no novo: consumo = o que faltava no antigo + o que passou no novo', () => {
    const segs = buildSegments(['novo'], [{ meterId: 'm1', deviceId: 'novo', multiplier: 1 }], [swap({})]);
    // antigo 100 → 107 (retirada), novo 2 (instalação) → 9: consumo 14
    expect(dialAt(segs, 'novo', day(15), 9) - dialAt(segs, 'novo', day(1), 100)).toBeCloseTo(14);
    expect(segs[0]).toMatchObject({ source: 'novo', since: day(10).toISOString(), mark: 2, mark_dial: 2 });
    expect(segs[1]).toMatchObject({ source: 'velho', until: day(10).toISOString(), mark: null });
  });

  it('respeita multiplicadores diferentes', () => {
    const segs = buildSegments(['novo'], [{ meterId: 'm1', deviceId: 'novo', multiplier: 0.1 }], [swap({ oldMultiplier: 0.001, newMultiplier: 0.1 })]);
    expect(dialAt(segs, 'novo', day(15), 90, 0.1) - dialAt(segs, 'novo', day(1), 100_000, 0.1)).toBeCloseTo(14);
  });

  it('duas trocas no mesmo período', () => {
    const segs = buildSegments(
      ['c'],
      [{ meterId: 'm1', deviceId: 'c', multiplier: 1 }],
      [swap({ replacedAt: day(20), oldDeviceId: 'b', oldFinalReading: 50, newInitialReading: 10 }), swap({ oldDeviceId: 'a', oldFinalReading: 107, newInitialReading: 2 })],
    );
    // a: 100→107 (7), b: 2→50 (48), c: 10→11 (1)
    expect(dialAt(segs, 'c', day(25), 11) - dialAt(segs, 'c', day(1), 100)).toBeCloseTo(56);
    expect(segs.map((s) => s.source)).toEqual(['c', 'b', 'a']);
  });

  it('mesmo rádio em medidor novo: a série é cortada na troca', () => {
    const segs = buildSegments(['r'], [{ meterId: 'm1', deviceId: 'r', multiplier: 1 }], [swap({ oldDeviceId: 'r', newInitialReading: 0 })]);
    expect(dialAt(segs, 'r', day(15), 4) - dialAt(segs, 'r', day(1), 100)).toBeCloseTo(11);
  });

  it('dispositivo reaproveitado em outro medidor não leva o histórico da unidade anterior', () => {
    const segs = buildSegments(['velho'], [{ meterId: 'm2', deviceId: 'velho', multiplier: 1 }], [swap({})]);
    expect(segs).toMatchObject([{ source: 'velho', since: day(10).toISOString(), until: null, scale: 1, shift: 0, mark: null }]);
    expect(segmentAt(segs, 'velho', day(5))).toBeUndefined();
  });

  it('medidor antigo sem leitura nenhuma: conta só a partir da instalação', () => {
    const segs = buildSegments(['novo'], [{ meterId: 'm1', deviceId: 'novo', multiplier: 1 }], [swap({ oldDeviceId: null, oldFinalReading: null })]);
    expect(segs[1]).toMatchObject({ source: null, shift: 0 });
    expect(segmentAt(segs, 'novo', day(5))?.source).toBeNull();
  });
});

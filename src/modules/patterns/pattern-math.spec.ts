import { describe, expect, it } from 'vitest';
import { evaluatePattern, HourValue, learnPattern, weightedQuantile } from './pattern-math.js';

const TZ = 'America/Sao_Paulo';
// 00:00 de 01/12/2026 em São Paulo (UTC-3)
const START = Date.UTC(2026, 11, 1, 3);
const H = 3600 * 1000;

/** Apartamento típico: madrugada parada, picos de manhã e à noite. */
function typical(h: number, weekend: boolean) {
  if (h >= 1 && h < 5) return 0;
  if (h === 7 || h === 20) return weekend ? 0.06 : 0.08;
  if (h >= 6 && h <= 22) return 0.02;
  return 0.005;
}

function series(days: number, f: (day: number, h: number, weekend: boolean) => number): HourValue[] {
  const out: HourValue[] = [];
  for (let d = 0; d < days; d++) {
    const weekday = new Date(START + d * 24 * H + 12 * H).getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    for (let h = 0; h < 24; h++) out.push({ t: new Date(START + (d * 24 + h) * H), value: f(d, h, weekend) * (1 + (((d * 7 + h * 3) % 5) - 2) * 0.05) });
  }
  return out;
}

describe('weightedQuantile', () => {
  it('mediana simples', () => {
    expect(weightedQuantile([1, 2, 3], [1, 1, 1], 0.5)).toBe(2);
  });
  it('peso maior puxa o quantil', () => {
    expect(weightedQuantile([1, 10], [9, 1], 0.5)).toBeLessThan(2);
  });
});

describe('learnPattern', () => {
  it('fica aprendendo até ter 14 dias válidos', () => {
    const s = series(10, (_d, h, w) => typical(h, w));
    const p = learnPattern(s, { tz: TZ, now: new Date(START + 10 * 24 * H + 10 * H) }, null, 0.005);
    expect(p.status).toBe('learning');
    expect(p.validDays).toBe(10);
    expect(p.requiredDays).toBe(14);
  });

  it('dias com poucas horas medidas não contam', () => {
    const s = series(20, (_d, h, w) => typical(h, w)).filter((x, i) => !(i >= 24 * 5 && i < 24 * 12 && i % 24 < 6));
    const p = learnPattern(s, { tz: TZ, now: new Date(START + 20 * 24 * H + 10 * H) }, null, 0.005);
    expect(p.validDays).toBe(13);
    expect(p.status).toBe('learning');
  });

  it('desenha o padrão por hora e separa fim de semana', () => {
    const s = series(28, (_d, h, w) => typical(h, w));
    const p = learnPattern(s, { tz: TZ, now: new Date(START + 28 * 24 * H + 10 * H) }, null, 0.005);
    expect(p.status).toBe('ready');
    expect(p.hourly.weekday[7].median).toBeCloseTo(0.08, 2);
    expect(p.hourly.weekend[7].median).toBeCloseTo(0.06, 2);
    expect(p.hourly.weekday[3].activeShare).toBe(0);
    expect(p.night?.median).toBe(0);
  });

  it('adapta a um novo patamar (morador novo) e recomeça o padrão', () => {
    const s = series(35, (d, h, w) => typical(h, w) * (d >= 28 ? 3 : 1));
    const p = learnPattern(s, { tz: TZ, now: new Date(START + 35 * 24 * H + 10 * H) }, null, 0.005);
    expect(p.change).toBe('up');
    expect(p.adaptedSince).toBe('2026-12-29');
    expect(p.validDays).toBe(7);
    expect(p.requiredDays).toBe(7);
    expect(p.status).toBe('ready');
    expect(p.hourly.weekday[7].median).toBeCloseTo(0.24, 1);
  });

  it('com menos dias depois da mudança fica adaptando', () => {
    const s = series(33, (d, h, w) => typical(h, w) * (d >= 27 ? 3 : 1));
    const p = learnPattern(s, { tz: TZ, now: new Date(START + 33 * 24 * H + 10 * H) }, null, 0.005);
    expect(p.status).toBe('adapting');
    expect(p.adaptedSince).toBe('2026-12-28');
    expect(p.validDays).toBe(6);
  });
});

describe('evaluatePattern', () => {
  const history = series(28, (_d, h, w) => typical(h, w));
  const now = new Date(START + 28 * 24 * H + 15 * H + 5 * 60 * 1000); // 29/12 15:05 (terça)
  const p = learnPattern(history, { tz: TZ, now }, null, 0.005);
  const today = (f: (h: number) => number, upTo = 15) =>
    Array.from({ length: upTo }, (_, h) => ({ t: new Date(START + (28 * 24 + h) * H), value: f(h) }));

  it('dia normal não alerta', () => {
    const e = evaluatePattern(p, today((h) => typical(h, false)), now, TZ);
    expect(e.score).toBeLessThan(1.5);
  });

  it('pico fora do horário habitual', () => {
    const e = evaluatePattern(p, today((h) => (h === 14 ? 0.4 : typical(h, false))), now, TZ);
    expect(e.reasons[0].check).toBe('hour_high');
    expect(e.score).toBeGreaterThan(3);
  });

  it('consumo contínuo de madrugada vira suspeita de vazamento', () => {
    const e = evaluatePattern(p, today((h) => (h >= 1 && h < 5 ? 0.02 : typical(h, false))), now, TZ);
    expect(e.reasons.map((r) => r.check)).toContain('night');
    expect(e.score).toBeGreaterThan(2);
  });

  it('sem consumo em horas que sempre têm consumo', () => {
    const e = evaluatePattern(p, today((h) => (h >= 9 ? 0 : typical(h, false))), now, TZ);
    const idle = e.reasons.find((r) => r.check === 'idle');
    expect(idle?.hours).toBe(6);
    expect(idle?.score).toBe(3);
  });

  it('não alerta enquanto aprende', () => {
    const young = learnPattern(series(5, (_d, h, w) => typical(h, w)), { tz: TZ, now }, null, 0.005);
    const e = evaluatePattern(young, today(() => 5), now, TZ);
    expect(e.score).toBe(0);
  });
});

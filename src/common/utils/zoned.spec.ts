import { describe, expect, it } from 'vitest';
import { cycleStart, startOfLocalDay, zonedMidnight } from './zoned.js';

const TZ = 'America/Sao_Paulo';

describe('datas no fuso', () => {
  it('meia-noite de São Paulo é 03:00 UTC', () => {
    expect(zonedMidnight(2026, 12, 9, TZ).toISOString()).toBe('2026-12-09T03:00:00.000Z');
  });
  it('início do dia e de ontem', () => {
    const t = new Date('2026-12-09T02:30:00Z'); // 23:30 do dia 8 em SP
    expect(startOfLocalDay(t, TZ).toISOString()).toBe('2026-12-08T03:00:00.000Z');
    expect(startOfLocalDay(t, TZ, 1).toISOString()).toBe('2026-12-07T03:00:00.000Z');
  });
  it('ciclo de leitura respeita o dia de fechamento e a virada de ano', () => {
    const t = new Date('2026-12-09T15:00:00Z');
    expect(cycleStart(t, TZ, 1).toISOString()).toBe('2026-12-01T03:00:00.000Z');
    expect(cycleStart(t, TZ, 15).toISOString()).toBe('2026-11-15T03:00:00.000Z');
    expect(cycleStart(new Date('2027-01-05T15:00:00Z'), TZ, 10).toISOString()).toBe('2026-12-10T03:00:00.000Z');
  });
});

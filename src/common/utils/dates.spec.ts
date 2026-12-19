import { describe, expect, it } from 'vitest';
import { parseFlexibleDate } from './dates.js';

const tz = 'America/Sao_Paulo';

describe('parseFlexibleDate', () => {
  it.each([
    ['2025-06-02 00:00', '2025-06-02T03:00:00.000Z'],
    ['2025-06-02T03:02:14', '2025-06-02T06:02:14.000Z'],
    ['02/06/2025 08:15', '2025-06-02T11:15:00.000Z'],
    ['2025-06-02T03:00:00Z', '2025-06-02T03:00:00.000Z'],
    ['2025-06-02T03:00:00-03:00', '2025-06-02T06:00:00.000Z'],
  ])('%s', (input, expected) => {
    expect(parseFlexibleDate(input, tz)?.toISOString()).toBe(expected);
  });

  it('entende epoch em segundos, ms e µs', () => {
    expect(parseFlexibleDate(1717295000)?.toISOString()).toBe('2024-06-02T02:23:20.000Z');
    expect(parseFlexibleDate(1717295000000)?.toISOString()).toBe('2024-06-02T02:23:20.000Z');
    expect(parseFlexibleDate(1717295000000000n)?.toISOString()).toBe('2024-06-02T02:23:20.000Z');
  });

  it('devolve null para valores inválidos', () => {
    expect(parseFlexibleDate('')).toBeNull();
    expect(parseFlexibleDate('ontem')).toBeNull();
  });
});

describe('parseFlexibleDate com fuso por extenso', () => {
  it('entende "dd/mm/aaaa, hh:mm:ss GMT-3" e "... UTC"', () => {
    expect(parseFlexibleDate('19/12/2026, 11:51:02 GMT-3', 'UTC')?.toISOString()).toBe('2026-12-19T14:51:02.000Z');
    expect(parseFlexibleDate('2026-12-18 05:00:00 UTC', 'America/Sao_Paulo')?.toISOString()).toBe('2026-12-18T05:00:00.000Z');
    expect(parseFlexibleDate('19/12/2026, 11:51:02', 'America/Sao_Paulo')?.toISOString()).toBe('2026-12-19T14:51:02.000Z');
  });
});

import { describe, expect, it } from 'vitest';
import { bytes, ago, hours, liters, num, pct } from './format';

describe('formatação pt-BR', () => {
  it('números com vírgula decimal', () => {
    expect(num(1234.56, 1)).toBe('1.234,6');
    expect(num(null)).toBe('—');
    expect(pct(42.4)).toBe('42%');
  });
  it('tempo relativo', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    expect(ago('2026-01-01T11:59:50Z', now)).toBe('agora');
    expect(ago('2026-01-01T11:50:00Z', now)).toBe('há 10 min');
    expect(ago('2026-01-01T09:00:00Z', now)).toBe('há 3 h');
    expect(ago('2025-12-30T12:00:00Z', now)).toBe('há 2 dias');
    expect(ago(null, now)).toBe('nunca');
  });
  it('duração em horas', () => {
    expect(hours(0.5)).toBe('30 min');
    expect(hours(5.25)).toBe('5,3 h');
    expect(hours(30)).toBe('1 dia e 6 h');
  });
  it('tamanho em disco', () => {
    expect(bytes(0)).toBe('0 B');
    expect(bytes(412_000_000)).toBe('412 MB');
    expect(bytes(1_250_000_000)).toBe('1,3 GB');
  });
  it('litros', () => {
    expect(liters(850)).toBe('850 L');
    expect(liters(25000)).toBe('25 m³');
  });
});

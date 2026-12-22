import { describe, expect, it } from 'vitest';
import { resolvePublicPeriod } from './public-period.js';

describe('período da API pública', () => {
  it('data sozinha vale em Brasília e o fim inclui o dia inteiro', () => {
    const p = resolvePublicPeriod({ from: '2026-11-01', to: '2026-11-30' });
    expect(p.from?.toISOString()).toBe('2026-11-01T03:00:00.000Z');
    expect(p.to?.toISOString()).toBe('2026-12-01T03:00:00.000Z');
  });
  it('data e hora com fuso vale como veio; vazio fica para o padrão do condomínio', () => {
    expect(resolvePublicPeriod({ from: '2026-11-01T10:00:00-03:00' }).from?.toISOString()).toBe('2026-11-01T13:00:00.000Z');
    expect(resolvePublicPeriod({})).toEqual({ from: undefined, to: undefined });
  });
  it.each([{ from: 'ontem' }, { from: '2026-02-31' }, { to: '2026-13-01' }, { from: '2026-12-02', to: '2026-12-01' }])('recusa %o', (q) => {
    expect(() => resolvePublicPeriod(q)).toThrow();
  });
});

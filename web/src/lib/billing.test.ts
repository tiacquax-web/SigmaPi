import { describe, expect, it } from 'vitest';
import { dayLabel, parseBr, toBr } from './billing';

describe('números digitados na cobrança', () => {
  it('aceita formato brasileiro e com ponto decimal', () => {
    expect(parseBr('1.234,56')).toBe(1234.56);
    expect(parseBr('R$ 10,5')).toBe(10.5);
    expect(parseBr('1234.56')).toBe(1234.56);
    expect(parseBr('1.234.567')).toBe(1234567);
    expect(parseBr('-10,00')).toBe(-10);
  });
  it('vazio é nulo e texto é inválido', () => {
    expect(parseBr(' ')).toBeNull();
    expect(parseBr('abc')).toBeNaN();
    expect(toBr(1.5)).toBe('1,5');
    expect(dayLabel('2026-12-01')).toBe('01/12/2026');
  });
});

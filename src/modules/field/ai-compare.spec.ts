import { describe, expect, it } from 'vitest';
import { compareAi, parseVisor } from './ai-compare.js';

const ai = (value: number | null, confidence: 'high' | 'medium' | 'low' = 'high') => ({ value, confidence, reason: null });

describe('compareAi', () => {
  it('aceita quem não digitou os decimais', () => {
    expect(compareAi(123, ai(123.456))).toBe('match');
    expect(compareAi(123.456, ai(123.456))).toBe('match');
  });
  it('acusa número diferente e vírgula fora do lugar', () => {
    expect(compareAi(132, ai(123.456))).toBe('ai_mismatch');
    expect(compareAi(123456, ai(123.456))).toBe('ai_mismatch');
  });
  it('foto ilegível ou leitura insegura pede conferência, mesmo com valor igual', () => {
    expect(compareAi(123, ai(null))).toBe('ai_unreadable');
    expect(compareAi(123, ai(123, 'low'))).toBe('ai_unreadable');
  });
});

describe('parseVisor', () => {
  it('lê zeros à esquerda e vírgula', () => {
    expect(parseVisor('00123,456')).toBe(123.456);
    expect(parseVisor('00042')).toBe(42);
  });
  it('recusa o que não é número', () => {
    for (const t of [null, '', '12?4', '1.234,5', '-3', 'm3']) expect(parseVisor(t)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { whatsappNumber } from './SelfReadingModal';

describe('whatsappNumber', () => {
  it('completa com o 55 e tira a formatação', () => {
    expect(whatsappNumber('(11) 98888-7777')).toBe('5511988887777');
    expect(whatsappNumber('011 3333-4444')).toBe('551133334444');
    expect(whatsappNumber('+55 21 99999-0000')).toBe('5521999990000');
  });
  it('recusa o que não é telefone', () => {
    for (const p of [null, '', 'ramal 12', '99999-0000']) expect(whatsappNumber(p)).toBeNull();
  });
});

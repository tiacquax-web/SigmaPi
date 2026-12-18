import { describe, expect, it } from 'vitest';
import { norm, unitKey, unitOf } from './meter-assign.js';
import { splitUnit } from './unit-label.js';

describe('associação de medidores em lote', () => {
  it('compara nomes de condomínio sem acento e caixa', () => {
    expect(norm('  East Side  Méier ')).toBe(norm('east side meier'));
  });

  it('monta a unidade a partir de bloco e unidade da planilha', () => {
    expect(unitOf({ block: 'Bloco A', unit: '101' }, 'x')).toEqual({ block: 'Bloco A', number: '101' });
    expect(unitOf({ block: 'Bloco A', unit: 'Apto 101' }, 'x')).toEqual({ block: 'Bloco A', number: '101' });
    expect(unitOf({ unit: 'Torre 2 - 34' }, 'x')).toEqual({ block: 'Torre 2', number: '34' });
    expect(unitOf({ unit: 'Apto 101 - Bloco A' }, 'x')).toEqual({ block: 'Bloco A', number: '101' });
  });

  it('sem unidade usa o nome do medidor, e o geral vai para "Geral"', () => {
    expect(unitOf({}, 'Apto 304')).toEqual({ block: '', number: '304' });
    expect(unitOf({ mainMeter: true }, 'Entrada')).toEqual({ block: '', number: 'Geral' });
    expect(unitOf({}, 'Hidrômetro com um nome muito comprido que passa de cinquenta letras').number.length).toBeLessThanOrEqual(50);
  });

  it('a chave da unidade ignora acento e caixa', () => {
    expect(unitKey('c1', { block: 'Bloco Á', number: '101' })).toBe(unitKey('c1', { block: 'bloco a', number: '101' }));
  });

  it('separa unidade antes do bloco', () => {
    expect(splitUnit('Apto 101 - Bloco A')).toEqual({ block: 'Bloco A', number: '101' });
    expect(splitUnit('Bloco 2 Apto 34')).toEqual({ block: 'Bloco 2', number: '34' });
  });
});

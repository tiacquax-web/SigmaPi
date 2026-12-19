import { describe, expect, it } from 'vitest';
import { matchSheet, parseReadingValue } from './manualReadings';

const targets = [
  { meterId: 'm1', medidor: '3617386427', bloco: '1', unidade: '101' },
  { meterId: 'm2', medidor: '3617624909', bloco: '1', unidade: '102' },
  { meterId: 'm3', medidor: '3617000001', bloco: '2', unidade: '101' },
];

describe('planilha de leituras manuais', () => {
  it('aceita o modelo com dispositivo/apartamento e ignora linhas em branco', () => {
    const rows = [
      ['dispositivo', 'data_hora', 'metrica', 'valor', 'unidade', 'apartamento'],
      ['3617386427', '25/11/2026 00:00', 'volume', '141,175', 'm3', '1/101'],
      ['3617624909', '25/11/2026 00:00', 'volume', '', 'm3', '1/102'],
    ];
    const r = matchSheet(rows, targets);
    expect(r.errors).toEqual([]);
    expect([...r.values.keys()]).toEqual(['m1']);
    expect(r.values.get('m1')?.value).toBe(141.175);
    expect(r.values.get('m1')?.time).toBeTruthy();
  });

  it('acha pela unidade quando não há medidor, com ou sem bloco', () => {
    const r = matchSheet(
      [
        ['apartamento', 'leitura'],
        ['1/102', '416.595'],
        ['2 · 101', '10'],
        ['9/999', '1'],
      ],
      targets,
    );
    expect(r.values.get('m2')?.value).toBe(416.595);
    expect(r.values.get('m3')?.value).toBe(10);
    expect(r.errors).toHaveLength(1);
  });

  it('valores', () => {
    expect(parseReadingValue('1.234,5')).toBe(1234.5);
    expect(parseReadingValue('')).toBeNull();
    expect(parseReadingValue('abc')).toBeNaN();
  });
});

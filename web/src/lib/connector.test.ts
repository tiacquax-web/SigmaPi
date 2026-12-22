import { describe, expect, it } from 'vitest';
import { cleanMap, headerRowIndex, randomSecret, sheetToObjects, sourceOf, VALUE_KINDS, valueKind } from './connector';

describe('conector configurável', () => {
  it('pula título e endereço até o cabeçalho e trata colunas repetidas ou sem nome', () => {
    const rows = [['Condomínio Exemplo'], ['Leitura atual', '27/05/2026'], ['Bloco', 'Unidade', 'Medidor', 'Leitura', 'Leitura', ''], ['1', '101', 'A1', '119', '122', 'x'], ['', '', '', '', '', '']];
    expect(headerRowIndex(rows)).toBe(2);
    expect(sheetToObjects(rows)).toEqual([{ Bloco: '1', Unidade: '101', Medidor: 'A1', Leitura: '119', 'Leitura (2)': '122', 'Coluna 6': 'x' }]);
    expect(sheetToObjects([])).toEqual([]);
  });

  it('reconhece o tipo do valor pelo multiplicador', () => {
    for (const k of VALUE_KINDS) expect(valueKind({ path: 'x', metric: k.metric, factor: k.factor })).toBe(k.key);
    expect(valueKind({ path: 'x', metric: 'volume', factor: '0,01' })).toBe('custom:volume');
  });

  it('manda só o que está preenchido', () => {
    expect(cleanMap({ list: '', deviceId: '', values: [{ path: ' ', metric: 'volume' }] })).toBeUndefined();
    expect(cleanMap({ list: 'd', deviceId: 'id', values: [{ path: 'v', metric: 'volume', factor: '0,01' }, { path: '', metric: 'battery' }] })?.values).toEqual([{ path: 'v', metric: 'volume', unit: undefined, factor: 0.01 }]);
  });

  it('descobre a origem pelas configurações', () => {
    expect(sourceOf({ generic: { http: {} } })).toBe('api');
    expect(sourceOf({ generic: { webhook: {} } })).toBe('webhook');
    expect(sourceOf({ generic: {}, mqtt: {} })).toBe('mqtt');
    expect(sourceOf({ generic: {} })).toBe('sheet');
    expect(sourceOf({})).toBe('api');
  });

  it('gera segredos que cabem numa URL', () => {
    expect(randomSecret()).toMatch(/^[\w-]{32}$/);
    expect(randomSecret()).not.toBe(randomSecret());
  });
});

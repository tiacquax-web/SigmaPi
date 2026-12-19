import { describe, expect, it } from 'vitest';
import { parseDate, parseReadingsCsv } from './csv';

describe('importação de leituras CSV', () => {
  it('lê CSV do Excel pt-BR (ponto e vírgula, vírgula decimal, data brasileira)', () => {
    const { readings, errors } = parseReadingsCsv('﻿dispositivo;data_hora;metrica;valor;unidade\nHD-1;09/12/2026 10:30;volume;1.234,5;m3\n');
    expect(errors).toEqual([]);
    expect(readings).toHaveLength(1);
    expect(readings[0]).toMatchObject({ externalDeviceId: 'HD-1', metric: 'volume', value: 1234.5, unit: 'm3' });
    expect(new Date(readings[0].time).getDate()).toBe(9);
  });
  it('lê CSV com vírgula e ISO, e aponta linhas inválidas', () => {
    const { readings, errors } = parseReadingsCsv('HD-2,2026-12-09T10:00:00Z,level_percent,55.5\nHD-3,,volume,1');
    expect(readings[0].value).toBe(55.5);
    expect(errors).toHaveLength(1);
  });
  it('linha com valor em branco é ignorada (não vira leitura zero) e ponto decimal funciona com ";"', () => {
    const { readings, errors } = parseReadingsCsv('dispositivo;data_hora;metrica;valor;unidade;apartamento\n1;25/11/2026 00:00;volume;;m3;1/101\n2;25/11/2026 00:00;volume;141.175;m3;1/102\n');
    expect(readings).toHaveLength(1);
    expect(readings[0].value).toBe(141.175);
    expect(errors).toHaveLength(1);
  });
  it('datas', () => {
    expect(parseDate('lixo')).toBeNull();
    expect(parseDate('2026-01-02T03:04:05Z')).toBe('2026-01-02T03:04:05.000Z');
  });
});

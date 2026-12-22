import { describe, expect, it } from 'vitest';
import { AlertSeverity, DeviceKind } from '../../../../common/enums.js';
import { expandRecords, mapGeneric, parseNumber, parseWhen, suggestMapping } from './generic-mapper.js';
import { GenericMap, parseGenericSettings } from './generic-settings.js';
import { GENERIC_TEMPLATES } from './generic-templates.js';

const TZ = 'America/Sao_Paulo';
const receivedAt = new Date('2026-12-22T15:00:00Z');
const run = (payload: unknown, map: GenericMap, extra = {}) => mapGeneric(payload, map, { timezone: TZ, receivedAt, ...extra });

describe('parseNumber', () => {
  it('entende os formatos usados por fornecedores e planilhas', () => {
    const cases: [unknown, number | null][] = [
      ['1.234,56', 1234.56],
      ['1,234.56', 1234.56],
      ['1234.5', 1234.5],
      ['141,175', 141.175],
      ['1.234.567', 1234567],
      ['123,4 m³', 123.4],
      [' 1 534,27 ', 1534.27],
      ['-87', -87],
      ['1.5e3', 1500],
      [7, 7],
      ['abc', null],
      ['', null],
      ['A21L55', null],
      [true, null],
      [NaN, null],
    ];
    for (const [input, out] of cases) expect(parseNumber(input), String(input)).toBe(out);
    expect(parseNumber('1.234', 'comma')).toBe(1234);
    expect(parseNumber('1,234', 'point')).toBe(1234);
  });
});

describe('parseWhen', () => {
  const at = (v: unknown, h?: unknown, map = {}) => parseWhen(v, h, map, TZ)?.toISOString() ?? null;
  it('entende datas comuns, compactas, do Excel e com hora separada', () => {
    const expected = '2026-12-22T11:30:00.000Z';
    for (const v of ['22/12/2026 08:30', '22/12/26 08:30:00', '22-12-2026 8:30', '2026-12-22 08:30', '2026-12-22T08:30:00-03:00', '2026-12-22T11:30:00.000123456Z', '20261222083000', 1797939000, 1797939000000, '1797939000', '12/22/2026 8:30 AM']) {
      const map = String(v).endsWith('AM') ? { timeFormat: 'mdy' as const } : {};
      expect(at(v, undefined, map), String(v)).toBe(expected);
    }
    // 22/12/2026 = 46378 no Excel; 08:30 = 0,3541666667 do dia
    expect(at(46378 + 8.5 / 24)).toBe(expected);
    expect(at('46378.3541666667')).toBe(expected);
    expect(at('46378', '0.354166666666667')).toBe(expected);
    expect(at('22/12/2026', '08:30')).toBe(expected);
    expect(at('2026-12-22T00:00:00', '08:30')).toBe(expected);
    expect(at('20261222')).toBe('2026-12-22T03:00:00.000Z');
  });
  it('recusa datas que não existem', () => {
    for (const v of ['31/02/2026', '22/13/2026', 'ontem', '', null]) expect(at(v), String(v)).toBeNull();
  });
});

describe('mapGeneric', () => {
  it('lê listas dentro de listas, com o medidor no nível de cima', () => {
    const payload = { medidores: [{ serie: 'A1', apto: '101', leituras: [{ quando: '22/12/2026 08:00', litros: '1500' }, { quando: '22/12/2026 09:00', litros: '1600' }] }, { serie: 'A2', leituras: [] }] };
    const r = run(payload, { list: 'medidores.*.leituras', deviceId: '$pai.serie', deviceName: '$pai.apto', time: 'quando', values: [{ path: 'litros', metric: 'volume', factor: 0.001, unit: 'm3' }] });
    expect(r.readings.map((x) => [x.externalDeviceId, x.time.toISOString(), x.value, x.unit])).toEqual([
      ['A1', '2026-12-22T11:00:00.000Z', 1.5, 'm3'],
      ['A1', '2026-12-22T12:00:00.000Z', 1.6, 'm3'],
    ]);
    expect(r.devices).toEqual([expect.objectContaining({ externalId: 'A1', name: '101', kind: DeviceKind.METER })]);
  });

  it('lê objeto em que a chave é o medidor', () => {
    const r = run({ data: '22/12/2026', leituras: { A1: { total: 5 }, A2: { total: 6 } } }, { list: 'leituras.*', deviceId: '$chave', time: '$pai.$pai.data', values: [{ path: 'total', metric: 'volume' }] });
    expect(r.readings.map((x) => [x.externalDeviceId, x.value])).toEqual([['A1', 5], ['A2', 6]]);
  });

  it('lê uma linha por grandeza e avisa o que não tem correspondência', () => {
    const rows = [
      { id: 1, t: '2026-12-22T10:00:00Z', tipo: 'Consumo', v: '10,5' },
      { id: 1, t: '2026-12-22T10:00:00Z', tipo: 'BAT', v: 90 },
      { id: 1, t: '2026-12-22T10:00:00Z', tipo: 'xyz', v: 1 },
    ];
    const r = run(rows, { list: '', deviceId: 'id', time: 't', metricField: 'tipo', valueField: 'v', values: [{ path: 'consumo', metric: 'volume' }, { path: 'bat', metric: 'battery' }] });
    expect(r.readings.map((x) => [x.metric, x.value])).toEqual([['volume', 10.5], ['battery', 90]]);
    expect(r.warnings).toEqual(['1 registro com tipo de medição sem correspondência (ex.: xyz)']);
  });

  it('abre alarmes, tira o medidor do tópico e usa a hora de chegada', () => {
    const map: GenericMap = { list: '', deviceId: '$topico.1', values: [{ path: 'v', metric: 'level_cm' }], alarms: [{ path: 'leak', code: 'vazamento', message: 'Vazamento', severity: AlertSeverity.CRITICAL }, { path: 'st', equals: 'TAMPER', code: 'violacao', message: 'Violação', severity: AlertSeverity.WARNING }] };
    const r = run({ v: 120, leak: 'false', st: 'tamper' }, map, { topic: 'dev/R-9/data' });
    expect(r.alarms.map((a) => a.code)).toEqual(['violacao']);
    expect(r.readings[0]).toMatchObject({ externalDeviceId: 'R-9', time: receivedAt });
    expect(r.devices[0].kind).toBe(DeviceKind.RESERVOIR);
  });

  it('descarta datas no futuro, que travariam a coleta seguinte', () => {
    const r = run([{ id: 'x', t: '2030-01-01', v: 1 }], { list: '', deviceId: 'id', time: 't', values: [{ path: 'v', metric: 'volume' }] });
    expect(r.readings).toEqual([]);
    expect(r.warnings[0]).toMatch(/data impossível/);
  });

  it('aceita cabeçalho de planilha com ponto e valor solto', () => {
    const r = run([{ 'N. Série': 'S1', 'Leit. Atual': '12,5' }], { list: '', deviceId: 'N. Série', values: [{ path: 'Leit. Atual', metric: 'volume' }] });
    expect(r.readings[0].value).toBe(12.5);
    expect(run('77,1', { list: '', deviceId: '=UNICO', values: [{ path: '$valor', metric: 'volume' }] }).readings[0]).toMatchObject({ externalDeviceId: 'UNICO', value: 77.1 });
  });

  it('não alcança propriedades internas do JavaScript', () => {
    expect(expandRecords({ a: 1 }, '__proto__')).toEqual([]);
    expect(run([{ id: 'x' }], { list: '', deviceId: 'constructor.name', values: [] }).devices).toEqual([]);
  });
});

describe('suggestMapping', () => {
  it('acha a lista, o medidor, a data e os valores sozinho', () => {
    const { map } = suggestMapping({ status: 'ok', data: { items: [{ id: 9, numeroSerie: 'A21', dataLeitura: '2026-12-22 08:00', leituraAtual: '1534,27', bateria: 92, apto: '101' }] } });
    expect(map).toMatchObject({ list: 'data.items', deviceId: 'numeroSerie', time: 'dataLeitura', values: [{ path: 'leituraAtual', metric: 'volume' }, { path: 'bateria', metric: 'battery' }] });
  });
  it('acha o medidor no nível de cima e em chaves de objeto', () => {
    expect(suggestMapping([{ deviceId: 'A', readings: [{ time: '2026-12-22T00:00:00Z', liters: 10 }] }]).map).toMatchObject({ list: '*.readings', deviceId: '$pai.deviceId', values: [{ path: 'liters', metric: 'volume', factor: 0.001 }] });
    expect(suggestMapping({ leituras: { A1: { totalizador: 5 }, A2: { totalizador: 6 } } }).map).toMatchObject({ list: 'leituras.*', deviceId: '$chave' });
  });
  it('funciona com linhas de planilha', () => {
    const { map } = suggestMapping([{ Bloco: '1', Unidade: 'AP-0101', Chassis: 'X1', 'Data da Leitura': '22/12/2026', 'Leitura Anterior': '119', 'Leitura Atual': '122', Consumo: '3' }]);
    expect(map).toMatchObject({ list: '', deviceId: 'Chassis', time: 'Data da Leitura', values: [{ path: 'Leitura Atual', metric: 'volume' }] });
  });
});

describe('modelos e configuração', () => {
  it('cada modelo lê o próprio exemplo e passa na validação', () => {
    for (const t of GENERIC_TEMPLATES.filter((x) => x.sample)) {
      const s = parseGenericSettings({ generic: t.config });
      const r = run(t.sample, s.generic.map!, {});
      expect(r.readings.find((x) => x.metric === 'volume')?.value, t.code).toBe(1534.27);
      expect(r.warnings, t.code).toEqual([]);
    }
  });
  it('recusa o que é perigoso ou incompleto e descarta chaves desconhecidas', () => {
    const http = { readings: { path: '/x' } };
    expect(() => parseGenericSettings({ baseUrl: 'http://169.254.169.254', generic: { http } })).toThrow(/rede interna/);
    expect(() => parseGenericSettings({ generic: { http } })).toThrow(/endereço da API/);
    expect(() => parseGenericSettings({ baseUrl: 'https://a.com', generic: { http: { readings: { path: 'https://b.com/x' } } } })).toThrow(/só o caminho/);
    expect(() => parseGenericSettings({ batch: { driver: 'local', path: '/' } })).toThrow(/Arquivos/);
    expect(() => parseGenericSettings({ baseUrl: 'https://a.com', generic: { http: { readings: { path: '/x/{{dispositivo}}' } } } })).toThrow(/dispositivo/);
    const s = parseGenericSettings({ mqtt: { url: 'mqtts://b.com:8883', topics: ['a/#'], tlsFiles: { key: 'grouplink.key' } }, outra: 1 });
    expect(s.mqtt).toEqual({ url: 'mqtts://b.com:8883', topics: ['a/#'], qos: 1, clean: true });
    expect(s).not.toHaveProperty('outra');
  });
});

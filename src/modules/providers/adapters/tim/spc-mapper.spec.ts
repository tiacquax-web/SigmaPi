import { createServer, IncomingMessage, Server } from 'http';
import { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AlertSeverity, Metrics } from '../../../../common/enums.js';
import { ProviderContext } from '../../provider-adapter.interface.js';
import { TimAdapter, localDays, mergeDevices } from '../tim.adapter.js';
import { describePayload, mapAlarms, mapHealth, mapMeasurements, mapMqttMessage, parseRegion } from './spc-mapper.js';
import { ProviderRateLimitError } from './spc-client.js';
import { resolveSpcSettings } from './spc-settings.js';

const TZ = 'America/Sao_Paulo';
const s = resolveSpcSettings({});

// Exemplos no formato da documentação da SPC Manager.
const detail = (date: string) => ({
  region: 'UTC-3',
  DataUltimaComunicacao: null,
  HoraUltimaComunicacao: null,
  Medicao: [
    { DataMedicao: date, HoraMedicao: '10:00', CodInstalacao: 'UC1', NomeInstalacao: 'Apto 101', LeituraMecanico: '25.00', NumeroSerieDispositivo: 'D1', NumeroSerieMedidor: 'M1', Unidade: 'm3' },
    { DataMedicao: date, HoraMedicao: '09:00', CodInstalacao: 'UC1', NomeInstalacao: 'Apto 101', LeituraMecanico: '24.50', NumeroSerieDispositivo: 'D1', NumeroSerieMedidor: 'M1', Unidade: 'm3' },
    { DataMedicao: date, HoraMedicao: '00:00', CodInstalacao: 'UC2', NomeInstalacao: 'Apto 102', LeituraMecanico: '0', NumeroSerieDispositivo: 'D2', NumeroSerieMedidor: null, Unidade: 'm3' },
    { DataMedicao: date, HoraMedicao: '08:15', CodInstalacao: 'UC3', NomeInstalacao: 'Bloco A - energia', LeituraMecanico: '1200.40', NumeroSerieDispositivo: 'D3', NumeroSerieMedidor: 'M3', Unidade: 'kWh' },
  ],
});

const alarms = (date: string) => ({
  region: 'UTC-3',
  LimiteConsumo: [
    { DataMedicao: date, HoraMedicao: '14:20', CodInstalacao: 'UC1', NumeroSerieDispositivo: 'D1', NumeroSerieMedidor: 'M1', Unidade: 'm3', Descricao: 'Consumo diário acima do limite', CodigoAlarme: 'MAX_CONSUMPTION_DAILY', Limite: '5.00', Consumo: '20.00', Excedente: '15.00' },
    { DataMedicao: date, HoraMedicao: '00:05', CodInstalacao: 'UC3', Unidade: 'kWh', Descricao: 'Consumo mensal acima do limite', CodigoAlarme: 'MAX_CONSUMPTION_MONTHLY', Limite: '100.00', Consumo: '130.00', Excedente: '30.00' },
  ],
  FluxoReverso: [
    { DataMedicao: date, HoraMedicao: '03:10', CodInstalacao: 'UC2', Unidade: 'm3', Descricao: 'Fluxo reverso detectado', CodigoAlarme: 'REVERSE_FLOW', Volume: '0.05' },
  ],
});

describe('SPC Manager: mapeamento', () => {
  it('entende o fuso "region"', () => {
    expect(parseRegion('UTC-3')).toBe(-180);
    expect(parseRegion('UTC+05:30')).toBe(330);
    expect(parseRegion('UTC')).toBe(0);
    expect(parseRegion('qualquer')).toBeNull();
  });

  it('converte o consumo detalhado em leituras de totalizador', () => {
    const { devices, readings, skipped } = mapMeasurements(detail('2026-12-10'), s, TZ);
    expect(skipped).toBe(1); // UC2 sem telemetria ("0" às 00:00)
    expect(devices.map((d) => d.externalId)).toEqual(['UC1', 'UC2', 'UC3']);
    expect(devices[0]).toMatchObject({ name: 'Apto 101', metadata: { deviceSerial: 'D1', meterSerial: 'M1' } });
    const uc1 = readings.filter((r) => r.externalDeviceId === 'UC1');
    expect(uc1.map((r) => [r.time.toISOString(), r.metric, r.value, r.unit])).toEqual([
      ['2026-12-10T13:00:00.000Z', Metrics.VOLUME, 25, 'm³'],
      ['2026-12-10T12:00:00.000Z', Metrics.VOLUME, 24.5, 'm³'],
    ]);
    expect(readings.find((r) => r.externalDeviceId === 'UC3')).toMatchObject({ metric: Metrics.ENERGY, value: 1200.4, unit: 'kWh' });
  });

  it('aceita variações de formato: caixa das chaves, embrulho em data e lista de respostas', () => {
    const d = detail('2026-12-10');
    const lower = { region: 'UTC-3', medicao: d.Medicao.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.toLowerCase(), v]))) };
    expect(mapMeasurements(lower, s, TZ).readings).toHaveLength(3);
    expect(mapMeasurements({ data: d }, s, TZ).readings).toHaveLength(3);
    expect(mapMeasurements([d, detail('2026-12-09')], s, TZ).readings).toHaveLength(6);
    expect(mapMeasurements(d.Medicao, s, TZ).rows).toBe(4);
  });

  it('descreve a resposta para o diagnóstico', () => {
    expect(describePayload({ region: 'UTC-3', Medicao: [], DataUltimaComunicacao: null })).toBe('{ region: "UTC-3", Medicao: lista(0), DataUltimaComunicacao: null }');
    expect(describePayload('')).toBe('resposta vazia');
  });

  it('filtra por unidade consumidora', () => {
    expect(mapMeasurements(detail('2026-12-10'), s, TZ, ['UC3']).readings.map((r) => r.externalDeviceId)).toEqual(['UC3']);
  });

  it('converte LimiteConsumo e FluxoReverso com a criticidade do SigmaPi', () => {
    const custom = resolveSpcSettings({ alarmSeverity: { consumption_over_limit: 'critical', reverse_flow: 'info' } });
    const out = mapAlarms(alarms('2026-12-10'), custom, TZ);
    expect(out.map((a) => [a.externalDeviceId, a.code, a.severity, a.time.toISOString()])).toEqual([
      ['UC1', 'consumption_over_limit', AlertSeverity.CRITICAL, '2026-12-10T17:20:00.000Z'],
      ['UC3', 'consumption_over_limit_monthly', AlertSeverity.CRITICAL, '2026-12-10T03:05:00.000Z'],
      ['UC2', 'reverse_flow', AlertSeverity.INFO, '2026-12-10T06:10:00.000Z'],
    ]);
    expect(out[0].message).toBe('Consumo diário acima do limite (consumo 20 m³, limite 5 m³, excedente 15 m³)');
    expect(out[2].message).toContain('0,05 m³');
  });

  it('interpreta o health check (ok, degradado e 503)', () => {
    const deps = (db: string, platform = 'up') => ({
      platform: platform === 'up' ? { status: 'up' } : { status: 'down', error: 'HTTP 502' },
      mqttBroker: { status: 'up' },
      database: db === 'up' ? { status: 'up' } : { status: 'down', error: 'ECONNREFUSED' },
      messageQueue: { status: 'up' },
    });
    expect(mapHealth({ service: { status: 'ok' }, dependencies: deps('up') }, s).status).toBe('ok');
    const degraded = mapHealth({ service: { status: 'degraded' }, dependencies: deps('up', 'down') }, s);
    expect(degraded).toMatchObject({ status: 'degraded', message: 'Com falha: Plataforma (HTTP 502)' });
    expect(degraded.services).toHaveLength(4);
    expect(mapHealth({ service: { status: 'degraded' }, dependencies: deps('down') }, s, 503).status).toBe('down');
  });

  it('lê a mensagem MQTT de leitura em tempo real', () => {
    const msg = {
      data: '2026-08-17',
      hora: '10:17:42',
      leituras: {
        D22D0012766D: { cliente: 'Ponto da Empada', numero_serie: ' 251802SPC003288', unidade_consumidora: '3000014882', bateria: 85, totalizador: 2963.991 },
        F21I0000957D: { cliente: 'Outro Cliente', numero_serie: '251802SPC003288', unidade_consumidora: '3000015038', bateria: 85, totalizador: 1234.567 },
      },
    };
    const { devices, readings } = mapMqttMessage(msg, TZ);
    expect(devices[0]).toMatchObject({ externalId: '3000014882', name: 'Ponto da Empada', metadata: { meterSerial: 'D22D0012766D', deviceSerial: '251802SPC003288' } });
    expect(readings.filter((r) => r.metric === Metrics.VOLUME).map((r) => [r.externalDeviceId, r.value, r.time.toISOString()])).toEqual([
      ['3000014882', 2963.991, '2026-08-17T13:17:42.000Z'],
      ['3000015038', 1234.567, '2026-08-17T13:17:42.000Z'],
    ]);
    expect(readings.find((r) => r.metric === Metrics.BATTERY)?.value).toBe(85);
    const now = new Date('2026-12-10T12:00:00Z');
    expect(mapMqttMessage({ data: '', hora: '', leituras: msg.leituras }, TZ, now).readings[0].time).toEqual(now);
  });

  it('gera os dias locais do período', () => {
    expect(localDays(new Date('2026-11-29T12:00:00Z'), new Date('2026-12-01T12:00:00Z'), TZ)).toEqual(['2026-11-29', '2026-11-30', '2026-12-01']);
    expect(localDays(new Date('2026-12-09T02:00:00Z'), new Date('2026-12-09T12:00:00Z'), TZ)).toEqual(['2026-12-08', '2026-12-09']);
  });

  it('junta dados da mesma unidade vindos de respostas diferentes', () => {
    const out = mergeDevices([
      { externalId: 'UC-1', name: 'Apto 11', location: { site: 'Cond. A' }, metadata: { deviceSerial: 'D1' } },
      { externalId: 'UC-1', name: 'UC-1', metadata: { provider: 'spc-manager' } },
    ]);
    expect(out).toEqual([{ externalId: 'UC-1', name: 'Apto 11', location: { site: 'Cond. A' }, metadata: { deviceSerial: 'D1', provider: 'spc-manager' } }]);
  });
});

describe('SPC Manager: coleta (servidor simulado)', () => {
  let server: Server;
  let baseUrl = '';
  const requests: { method: string; url: string; key?: string; body: any }[] = [];
  let mode: 'ok' | 'throttle' = 'ok';

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : null;
        requests.push({ method: req.method!, url: req.url!, key: req.headers['x-api-key'] as string, body });
        if (mode === 'throttle') return res.writeHead(429, { 'retry-after': '120' }).end();
        const date = body?.Parametro?.DataMedicao;
        res.setHeader('content-type', 'application/json');
        if (req.url === '/external-integration/health/live') return res.end(JSON.stringify({ service: { status: 'ok' }, dependencies: { database: { status: 'up' } } }));
        if (req.url === '/external-integration/api/v1/measurement') return res.end(JSON.stringify(detail(date)));
        if (req.url === '/external-integration/api/v1/measurement-detail') return res.end(JSON.stringify(detail(date)));
        if (req.url === '/external-integration/api/v1/alarms') return res.end(JSON.stringify(alarms(date)));
        if (req.url?.startsWith('/vazio/')) return res.end(JSON.stringify({ region: 'UTC-3', DataUltimaComunicacao: null, Medicao: [], LimiteConsumo: [], FluxoReverso: [] }));
        if (req.url?.startsWith('/html')) return res.end(JSON.stringify({ mensagem: 'página qualquer' }));
        res.writeHead(404).end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/external-integration/api/v1`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const ctx = (settings: Record<string, unknown> = {}): ProviderContext => ({
    connection: { id: 'c1' } as ProviderContext['connection'],
    credentials: { apiToken: 'segredo' },
    settings: { baseUrl, limits: { minRequestIntervalMs: 0 }, ...settings },
  });

  it('consulta só as rotas de consulta, com o corpo Parametro', async () => {
    mode = 'ok';
    requests.length = 0;
    const r = await new TimAdapter().collect(ctx(), { since: null, lastSyncAt: null });
    expect(requests.every((x) => x.key === 'segredo')).toBe(true);
    expect(requests[0]).toMatchObject({ method: 'GET', url: '/external-integration/health/live' });
    const data = requests.slice(1);
    expect(data.every((x) => x.method === 'POST')).toBe(true);
    expect(new Set(data.map((x) => x.url))).toEqual(new Set(['/external-integration/api/v1/measurement-detail', '/external-integration/api/v1/alarms']));
    expect(data[0].body).toEqual({ Parametro: { DataMedicao: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) } });
    expect(r.health?.status).toBe('ok');
    expect(r.devices).toHaveLength(3);
    expect(r.alarms.some((a) => a.code === 'reverse_flow')).toBe(true);
  });

  it('explica na saúde quando nenhuma medição entra', async () => {
    mode = 'ok';
    const r = await new TimAdapter().collect(ctx({ filters: { units: ['NAO-EXISTE', 'X2', 'X3', 'X4'] } }), { since: null, lastSyncAt: null });
    expect(r.readings).toHaveLength(0);
    expect(r.health?.collect?.note).toMatch(/nenhuma é de unidade do filtro.*UC1/);
    expect(r.warnings?.[0]).toBe(r.health?.collect?.note);
  });

  it('resposta sem medições: tenta a consolidada e explica', async () => {
    mode = 'ok';
    requests.length = 0;
    const empty = { ...ctx({ endpoints: { health: '' }, limits: { minRequestIntervalMs: 0, backfillDays: 0 } }), credentials: { apiToken: 'segredo', baseUrl: baseUrl.replace('/external-integration/api/v1', '/vazio') } };
    const r = await new TimAdapter().collect(empty, { since: null, lastSyncAt: null });
    expect(requests.map((x) => x.url)).toEqual(['/vazio/measurement-detail', '/vazio/measurement', '/vazio/alarms']);
    expect(r.health?.collect).toMatchObject({ rows: 0, readings: 0 });
    expect(r.health?.collect?.note).toContain('respondeu sem nenhuma medição');
    expect(r.health?.collect?.note).toContain('Medicao: lista(0)');
  });

  it('com poucas unidades no filtro, consulta por CodInstalacao', async () => {
    mode = 'ok';
    requests.length = 0;
    // Ontem e hoje: as leituras de hoje (09:00 e 10:00) ainda estão no futuro se o teste roda de madrugada.
    const r = await new TimAdapter().collect(ctx({ filters: { units: ['UC1'] }, limits: { minRequestIntervalMs: 0, backfillDays: 1 } }), { since: null, lastSyncAt: null });
    expect(requests.slice(1).map((x) => x.body.Parametro.CodInstalacao)).toEqual(['UC1', 'UC1', 'UC1', 'UC1']);
    expect(new Set(r.readings.map((x) => x.externalDeviceId))).toEqual(new Set(['UC1']));
  });

  it('respeita o teto de chamadas por coleta', async () => {
    mode = 'ok';
    requests.length = 0;
    const r = await new TimAdapter().collect(ctx({ limits: { minRequestIntervalMs: 0, maxRequestsPerRun: 1 } }), { since: null, lastSyncAt: null });
    expect(requests).toHaveLength(1);
    expect(r.warnings?.length).toBeGreaterThan(0);
  });

  it('testa a conexão de verdade: chave, formato da resposta e saúde', async () => {
    mode = 'ok';
    requests.length = 0;
    const r = await new TimAdapter().testConnection(ctx());
    expect(requests.map((x) => [x.method, x.url, x.key])).toEqual([
      ['POST', '/external-integration/api/v1/measurement', 'segredo'],
      ['GET', '/external-integration/health/live', 'segredo'],
    ]);
    expect(r.checks[1]).toBe('3 unidade(s) consumidora(s) no escopo da chave, 2 com leitura hoje');
    expect(r.health?.status).toBe('ok');
  });

  it('falha o teste quando a resposta não está no formato da SPC Manager', async () => {
    mode = 'ok';
    const wrong = { ...ctx(), credentials: { apiToken: 'segredo', baseUrl: baseUrl.replace('/external-integration/api/v1', '/html') } };
    await expect(new TimAdapter().testConnection(wrong)).rejects.toThrow();
  });

  it('adia a coleta quando a API pede para esperar (429)', async () => {
    mode = 'throttle';
    await expect(new TimAdapter().collect(ctx(), { since: null, lastSyncAt: null })).rejects.toBeInstanceOf(ProviderRateLimitError);
  });

  it('exige chave cadastrada', async () => {
    await expect(new TimAdapter().collect({ ...ctx(), credentials: {} }, { since: null, lastSyncAt: null })).rejects.toThrow(/chave/);
  });
});

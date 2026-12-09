import { createServer, IncomingMessage, Server } from 'http';
import { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AlertSeverity, Metrics } from '../../../../common/enums.js';
import { ProviderContext } from '../../provider-adapter.interface.js';
import { TimAdapter, localDays } from '../tim.adapter.js';
import { classifyAlarm, mapAlarms, mapHealth, mapReadings } from './spc-mapper.js';
import { ProviderRateLimitError } from './spc-client.js';
import { resolveSpcSettings } from './spc-settings.js';

const TZ = 'America/Sao_Paulo';
const s = resolveSpcSettings({});

describe('SPC Manager: mapeamento', () => {
  it('lê registros planos com planta e totalizador', () => {
    const body = {
      data: [
        { unitId: 'UC-10', unitName: 'Apto 101', plantId: 'P1', plantName: 'Cond. Central', timestamp: '2026-12-09T10:00:00-03:00', totalizer: '1.234,5', consumption: 0.42 },
      ],
    };
    const { devices, readings } = mapReadings(body, s, TZ, '2026-12-09');
    expect(devices[0]).toMatchObject({ externalId: 'UC-10', name: 'Apto 101', location: { site: 'Cond. Central' }, metadata: { plantId: 'P1' } });
    expect(readings).toHaveLength(2);
    expect(readings.find((r) => r.metric === Metrics.VOLUME)).toMatchObject({ value: 1234.5, unit: 'm³' });
    expect(readings.find((r) => r.metric === 'consumption')?.time.toISOString()).toBe('2026-12-09T13:00:00.000Z');
  });

  it('lê leituras horárias aninhadas por unidade, com só a hora', () => {
    const body = [{ id: 'UC-7', readings: [{ id: 99, hour: 0, consumo: 1 }, { id: 100, hour: 13, consumo: 2 }] }];
    const { readings } = mapReadings(body, s, TZ, '2026-12-09');
    expect(readings.map((r) => [r.externalDeviceId, r.time.toISOString(), r.value])).toEqual([
      ['UC-7', '2026-12-09T03:00:00.000Z', 1],
      ['UC-7', '2026-12-09T16:00:00.000Z', 2],
    ]);
  });

  it('classifica os dois alarmes e aplica a criticidade do SigmaPi', () => {
    expect(classifyAlarm('Consumo acima do limite', s)).toBe('consumption_over_limit');
    expect(classifyAlarm('REVERSE_FLOW', s)).toBe('reverse_flow');
    expect(classifyAlarm('Fluxo Reverso (CCW)', s)).toBe('reverse_flow');
    expect(classifyAlarm('bateria fraca', s)).toBe('other');

    const custom = resolveSpcSettings({ alarmSeverity: { consumption_over_limit: 'critical' } });
    const alarms = mapAlarms(
      { items: [{ id: 'A1', unitId: 'UC-1', type: 'Consumo acima do limite', value: 3.2, limit: 2, date: '2026-12-09T15:00:00Z' }, { unitId: 'UC-2', type: 'fluxo reverso' }] },
      custom,
      TZ,
      '2026-12-09',
    );
    expect(alarms[0]).toMatchObject({ externalDeviceId: 'UC-1', code: 'consumption_over_limit', severity: AlertSeverity.CRITICAL });
    expect(alarms[0].message).toContain('limite 2');
    expect(alarms[1]).toMatchObject({ externalDeviceId: 'UC-2', code: 'reverse_flow', severity: AlertSeverity.CRITICAL });
    expect(alarms[1].time.toISOString()).toBe('2026-12-09T03:00:00.000Z');
  });

  it('interpreta o status de saúde em formatos comuns', () => {
    expect(mapHealth({ status: 'UP' }, s).status).toBe('ok');
    const h = mapHealth({ status: 'UP', components: { api: { status: 'UP' }, coleta: { status: 'DOWN' } } }, s);
    expect(h.status).toBe('down');
    expect(h.services).toHaveLength(2);
    expect(mapHealth({ services: [{ name: 'api', status: 'degraded' }] }, s).status).toBe('degraded');
    expect(mapHealth({}, s).status).toBe('ok');
  });

  it('gera os dias locais do período', () => {
    expect(localDays(new Date('2026-11-29T12:00:00Z'), new Date('2026-12-01T12:00:00Z'), TZ)).toEqual(['2026-11-29', '2026-11-30', '2026-12-01']);
    expect(localDays(new Date('2026-12-09T02:00:00Z'), new Date('2026-12-09T12:00:00Z'), TZ)).toEqual(['2026-12-08', '2026-12-09']);
  });
});

describe('SPC Manager: coleta (servidor simulado)', () => {
  let server: Server;
  let baseUrl = '';
  const requests: { method: string; url: string; auth?: string }[] = [];
  let mode: 'ok' | 'throttle' = 'ok';

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res) => {
      requests.push({ method: req.method!, url: req.url!, auth: req.headers.authorization });
      if (mode === 'throttle') {
        res.writeHead(429, { 'retry-after': '120' }).end();
        return;
      }
      const url = new URL(req.url!, 'http://x');
      const date = url.searchParams.get('date');
      res.setHeader('content-type', 'application/json');
      if (url.pathname === '/health') return res.end(JSON.stringify({ status: 'UP' }));
      if (url.pathname === '/readings/hourly')
        return res.end(JSON.stringify({ data: [{ unitId: 'UC-1', plantName: 'Planta A', readings: [{ hour: 1, consumption: 0.1, totalizer: 10 }] }] }));
      if (url.pathname === '/readings/latest')
        return res.end(JSON.stringify({ data: [{ unitId: 'UC-1', unitName: 'Apto 1', timestamp: `${date}T09:15:00-03:00`, totalizer: 10.4 }] }));
      if (url.pathname === '/alarms') return res.end(JSON.stringify({ data: [{ unitId: 'UC-1', type: 'REVERSE_FLOW' }] }));
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const ctx = (settings: Record<string, unknown> = {}): ProviderContext => ({
    connection: { id: 'c1' } as ProviderContext['connection'],
    credentials: { apiToken: 'segredo' },
    settings: { baseUrl, limits: { minRequestIntervalMs: 0 }, filters: { plants: ['P1', 'P2'] }, ...settings },
  });

  it('coleta saúde, leituras e alarmes só com GET, filtrando por planta', async () => {
    mode = 'ok';
    requests.length = 0;
    const r = await new TimAdapter().collect(ctx(), { since: null, lastSyncAt: null });
    expect(requests.every((x) => x.method === 'GET' && x.auth === 'Bearer segredo')).toBe(true);
    expect(requests.filter((x) => x.url.startsWith('/readings/hourly')).every((x) => /plantId=P1(%2C|,)P2/.test(x.url))).toBe(true);
    expect(r.health?.status).toBe('ok');
    expect(r.readings.some((x) => x.metric === Metrics.VOLUME && x.value === 10.4)).toBe(true);
    expect(r.alarms[0]).toMatchObject({ code: 'reverse_flow', severity: 'critical' });
    expect(r.devices.find((d) => d.name === 'Apto 1')).toBeTruthy();
  });

  it('respeita o teto de chamadas por coleta', async () => {
    mode = 'ok';
    requests.length = 0;
    const r = await new TimAdapter().collect(ctx({ limits: { minRequestIntervalMs: 0, maxRequestsPerRun: 2 } }), { since: null, lastSyncAt: null });
    expect(requests).toHaveLength(2);
    expect(r.warnings?.length).toBeGreaterThan(0);
  });

  it('adia a coleta quando a API pede para esperar (429)', async () => {
    mode = 'throttle';
    await expect(new TimAdapter().collect(ctx(), { since: null, lastSyncAt: null })).rejects.toBeInstanceOf(ProviderRateLimitError);
  });

  it('exige chave cadastrada', async () => {
    await expect(new TimAdapter().collect({ ...ctx(), credentials: {} }, { since: null, lastSyncAt: null })).rejects.toThrow(/chave/);
  });
});

describe('SPC Manager: unidades repetidas', () => {
  it('junta nome e planta vindos de respostas diferentes', async () => {
    const { mergeDevices } = await import('../tim.adapter.js');
    const out = mergeDevices([
      { externalId: 'UC-1', name: 'Apto 11', location: { site: 'Cond. A' }, metadata: { plantId: 'P1' } },
      { externalId: 'UC-1', name: 'UC-1', metadata: { provider: 'spc-manager' } },
    ]);
    expect(out).toEqual([{ externalId: 'UC-1', name: 'Apto 11', location: { site: 'Cond. A' }, metadata: { plantId: 'P1', provider: 'spc-manager' } }]);
  });
});

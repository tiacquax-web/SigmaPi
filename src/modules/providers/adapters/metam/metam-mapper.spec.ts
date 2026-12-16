import { createServer, IncomingMessage, Server } from 'http';
import { AddressInfo } from 'net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AlertSeverity, DeviceKind, DeviceStatus, Metrics } from '../../../../common/enums.js';
import { ProviderContext } from '../../provider-adapter.interface.js';
import { MetamAdapter } from '../metam.adapter.js';
import { ProviderRateLimitError } from '../tim/spc-client.js';
import { jwtExpiry, resetMetamTokenCache } from './metam-client.js';
import { locationDevice, mapAlerts, mapLocationDetail, metamIds, parseLocations } from './metam-mapper.js';
import { resolveMetamSettings } from './metam-settings.js';

const s = resolveMetamSettings({});

// Exemplos no formato real da Metam: datas "dd/mm/aaaa HH:MM:SS" no fuso da revenda (Brasília).
const list = (page = 1, next: number | null = null) => ({
  count: 2,
  total_items: 2,
  previous_page: null,
  next_page: next,
  total_pages: 1,
  data:
    page === 1
      ? [
          {
            client_name: 'Condomínio Central',
            resale_name: 'GroupLink',
            client_id: 7,
            installation_location_id: 11,
            installation_location_description: 'Cisterna Bloco A',
            imei: '860000000000011',
            model_name: 'M-Level',
            operator_name: 'Vivo',
            last_report: '15/12/2026 09:00:00',
            is_virtual: false,
            equipment_model_id: 3,
            equipment_outputs: [{ description: 'Bomba 1', status: true }],
            status: 'active',
            communicating_equipment: true,
          },
          {
            client_name: 'Condomínio Central',
            client_id: 7,
            installation_location_id: 12,
            installation_location_description: 'Caixa Superior',
            imei: '860000000000012',
            last_report: '14/12/2026 05:00:00',
            communicating_equipment: false,
          },
        ]
      : [],
});

const detail = (id: number) => ({
  client_name: 'Condomínio Central',
  installation_location_description: id === 11 ? 'Cisterna Bloco A' : 'Caixa Superior',
  last_report_date: '15/12/2026 09:00:00',
  sla: 99.5,
  imei: `8600000000000${id}`,
  firmware_version: '1.2.3',
  signal_power: 21,
  equipment_outputs: [{ description: 'Bomba 1', status: true }],
  analogic_inputs: [
    {
      id: 101,
      description: 'Nível',
      signal_description: '4-20mA',
      unit: '%',
      channel: 1,
      reports: [
        { report_date: '15/12/2026 08:50:00', value: 63.5, trend: 0 },
        { report_date: '15/12/2026 09:00:00', value: 62, trend: -1 },
      ],
    },
    { id: 102, description: 'Altura', unit: 'mca', channel: 2, reports: [{ report_date: '15/12/2026 09:00:00', value: 1.5, trend: 0 }] },
    { id: 103, description: 'Tensão', unit: 'V', channel: 3, reports: [{ report_date: '15/12/2026 09:00:00', value: 12.1, trend: 0 }] },
  ],
  digital_inputs: [
    {
      id: 201,
      description: 'Hidrômetro entrada',
      channel: 1,
      logic_entry: { id: 1, description: 'Hidrômetro', unit: 'L' },
      reports: [{ report_date: '15/12/2026 09:00:00', status: false, pulse: 12500, daily_value: 300, ct_pulse: 1 }],
    },
    {
      id: 202,
      description: 'Boia',
      channel: 2,
      logic_entry: { id: 2, description: 'Estado', unit: '' },
      reports: [{ report_date: '15/12/2026 09:00:00', status: true, pulse: 0, daily_value: 0, ct_pulse: 0 }],
    },
  ],
  custom_fields: [],
  hourmeter: [],
  info: [],
  communicating_equipment: true,
});

const alerts = {
  count: 2,
  total_items: 2,
  previous_page: null,
  next_page: null,
  total_pages: 1,
  all_seen: false,
  data: [
    {
      id: 9,
      description: 'Nível baixo na cisterna',
      installation_location_description: 'Cisterna Bloco A',
      client_name: 'Condomínio Central',
      severity: 'Alta',
      last_status: 'new',
      date: '2026-12-15T11:55:00Z',
      alert_uid: 'abc-1',
      seen: false,
    },
    {
      id: 8,
      description: 'Sem comunicação',
      installation_location_description: 'Caixa Superior',
      client_name: 'Condomínio Central',
      severity: 'media',
      last_status: 'pending',
      date: '2026-12-01T10:00:00Z',
      alert_uid: 'abc-0',
      seen: true,
    },
  ],
};

describe('Metam: mapeamento', () => {
  it('lista os locais e aplica os filtros', () => {
    const all = parseLocations(list(), s);
    expect(all.items.map((l) => l.id)).toEqual([11, 12]);
    expect(all.items[0].lastReport?.toISOString()).toBe('2026-12-15T12:00:00.000Z'); // 09:00 em Brasília
    expect(parseLocations(list(), resolveMetamSettings({ filters: { locations: [12] } })).items.map((l) => l.id)).toEqual([12]);
    expect(parseLocations(list(), resolveMetamSettings({ filters: { clients: [99] } })).items).toHaveLength(0);
    const dev = locationDevice(all.items[1]);
    expect(dev).toMatchObject({ externalId: 'loc-12', kind: DeviceKind.GATEWAY, status: DeviceStatus.OFFLINE });
  });

  it('converte entradas analógicas e digitais em dispositivos e leituras', () => {
    const loc = parseLocations(list(), s).items[0];
    const d = mapLocationDetail(detail(11), loc, s);
    const byId = Object.fromEntries(d.devices.map((x) => [x.externalId, x]));
    expect(byId[metamIds.analog(11, 101)]).toMatchObject({ name: 'Cisterna Bloco A · Nível', kind: DeviceKind.RESERVOIR });
    expect(byId[metamIds.analog(11, 102)].kind).toBe(DeviceKind.RESERVOIR);
    expect(byId[metamIds.analog(11, 103)].kind).toBe(DeviceKind.OTHER);
    expect(byId[metamIds.digital(11, 201)].kind).toBe(DeviceKind.METER);

    const pick = (dev: string, metric: string) => d.readings.filter((r) => r.externalDeviceId === dev && r.metric === metric);
    expect(pick(metamIds.analog(11, 101), Metrics.LEVEL_PERCENT).map((r) => r.value)).toEqual([63.5, 62]);
    expect(pick(metamIds.analog(11, 102), Metrics.LEVEL_CM)[0]).toMatchObject({ value: 150, unit: 'cm' });
    expect(pick(metamIds.analog(11, 103), 'analog')[0]).toMatchObject({ value: 12.1, unit: 'V' });
    expect(pick(metamIds.digital(11, 201), Metrics.VOLUME)[0]).toMatchObject({ value: 12.5, unit: 'm³' });
    expect(pick(metamIds.digital(11, 202), 'status')[0].value).toBe(1);
    expect(pick(metamIds.digital(11, 202), Metrics.VOLUME)).toHaveLength(0);
    expect(pick('loc-11', Metrics.SIGNAL)[0].value).toBe(21);
    expect(d.unknownUnits).toEqual(['V']);
  });

  it('liga os alertas ao local pelo nome e para nos antigos', () => {
    const locs = parseLocations(list(), s).items;
    const r = mapAlerts(alerts, locs, s, new Date('2026-12-10T00:00:00Z'));
    expect(r.alarms).toHaveLength(1);
    expect(r.alarms[0]).toMatchObject({ externalDeviceId: 'loc-11', code: 'metam_abc-1', severity: AlertSeverity.CRITICAL, message: 'Nível baixo na cisterna' });
    expect(r.reachedOld).toBe(true);
    const all = mapAlerts(alerts, locs, s, null);
    expect(all.alarms[1]).toMatchObject({ severity: AlertSeverity.WARNING, message: 'Sem comunicação (situação na Metam: pendente)' });
  });

  it('lê a validade do JWT', () => {
    const payload = Buffer.from(JSON.stringify({ exp: 2_000_000_000 })).toString('base64url');
    expect(jwtExpiry(`x.${payload}.y`)).toBe(2_000_000_000_000);
    expect(jwtExpiry('invalido')).toBeNull();
  });
});

const BASIC_ONLY = { supervisories: '', equipment: '', analogInputs: '', alertRules: '', locationAlerts: '', events: '' };

describe('Metam: adaptador contra um servidor falso', () => {
  let server: Server;
  let baseUrl = '';
  let mode: 'ok' | 'throttle' | 'expired' = 'ok';
  let logins = 0;
  const requests: { method: string; url: string; auth?: string; body?: unknown }[] = [];
  const token = (n: number) => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, n })).toString('base64url')}.s`;

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : null;
        const url = new URL(req.url!, 'http://x');
        requests.push({ method: req.method!, url: url.pathname + url.search, auth: req.headers.authorization, body });
        res.setHeader('content-type', 'application/json');
        if (mode === 'throttle') return res.writeHead(429, { 'retry-after': '30' }).end('{}');
        if (url.pathname === '/api/auth/login') {
          if (body?.email !== 'ops@cliente.com' || body?.password !== 'senha') return res.writeHead(401).end(JSON.stringify({ message: 'E-mail incorreto(a)' }));
          logins++;
          return res.end(JSON.stringify({ access_token: token(logins), refresh_token: 'r', first_access: false }));
        }
        if (url.pathname === '/api/auth/refresh-token') return res.writeHead(401).end('{}');
        if (url.pathname === '/api/settings/resale-timezone' && req.headers.authorization) return res.end(JSON.stringify({ timezone: 'America/Sao_Paulo' }));
        if (url.pathname === '/api/healthy_check') return res.end(JSON.stringify({ database: 'conectado' }));
        if (!req.headers.authorization?.startsWith('Bearer ')) return res.writeHead(401).end(JSON.stringify({ detail: 'Unauthorized' }));
        if (mode === 'expired' && req.headers.authorization === `Bearer ${token(1)}`) return res.writeHead(401).end('{}');
        if (url.pathname === '/api/last-report/') return res.end(JSON.stringify(list(Number(url.searchParams.get('page')))));
        const m = url.pathname.match(/^\/api\/last-report\/(\d+)$/);
        if (m) return res.end(JSON.stringify(detail(Number(m[1]))));
        if (url.pathname === '/api/location/received-alerts') return res.end(JSON.stringify(alerts));
        res.writeHead(404).end('{}');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  beforeEach(() => resetMetamTokenCache());
  const ctx = (settings: Record<string, unknown> = {}, user = 'ops@cliente.com'): ProviderContext => ({
    connection: { id: 'c1' } as ProviderContext['connection'],
    credentials: { username: user, password: 'senha', baseUrl },
    // Só o básico (locais, detalhe, alertas); o que vem além disso tem testes em metam-extra.spec.ts.
    settings: { limits: { minRequestIntervalMs: 0 }, endpoints: BASIC_ONLY, backfillDays: 0, ...settings },
  });

  afterEach(() => vi.useRealTimers());

  it('faz login, lê locais, detalhes e alertas, só com GET nas consultas', async () => {
    // Os alertas de exemplo são de 15/12; a coleta só traz as últimas 24 h. Relógio fixo para o teste não vencer.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T15:00:00Z') });
    mode = 'ok';
    requests.length = 0;
    const r = await new MetamAdapter().collect(ctx(), { since: null, lastSyncAt: null });
    expect(requests[0]).toMatchObject({ method: 'POST', url: '/api/auth/login' });
    const data = requests.slice(1);
    expect(data.every((x) => x.method === 'GET' && x.auth?.startsWith('Bearer '))).toBe(true);
    expect(data.map((x) => x.url.split('?')[0])).toEqual(['/api/settings/resale-timezone', '/api/last-report/', '/api/last-report/12', '/api/last-report/11', '/api/location/received-alerts']);
    expect(r.devices.find((d) => d.externalId === 'loc-11')?.metadata).toMatchObject({ imei: '860000000000011', firmware: '1.2.3', clientName: 'Condomínio Central' });
    expect(r.readings.find((x) => x.metric === Metrics.LEVEL_PERCENT)?.time.toISOString()).toBe('2026-12-15T11:50:00.000Z');
    expect(r.alarms.map((a) => a.code)).toEqual(['metam_abc-1']); // o de 01/12 é anterior às últimas 24 h
    expect(r.warnings).toEqual(['Unidades sem métrica conhecida (gravadas como "analog"): V']);
    expect(r.health?.status).toBe('ok');
  });

  it('reaproveita o token e só detalha locais com envio novo', async () => {
    mode = 'ok';
    const c = ctx();
    await new MetamAdapter().collect(c, { since: null, lastSyncAt: null });
    requests.length = 0;
    await new MetamAdapter().collect(c, { since: null, lastSyncAt: new Date('2026-12-15T10:00:00Z') });
    expect(requests.map((x) => x.url.split('?')[0])).toEqual(['/api/last-report/', '/api/last-report/11', '/api/location/received-alerts']);
  });

  it('com token recusado, faz login de novo e repete a consulta', async () => {
    mode = 'expired';
    logins = 0;
    const r = await new MetamAdapter().collect(ctx({ importAlerts: false }), { since: null, lastSyncAt: null });
    expect(logins).toBe(2);
    expect(r.devices.length).toBeGreaterThan(0);
    mode = 'ok';
  });

  it('respeita o limite de chamadas por coleta', async () => {
    mode = 'ok';
    const r = await new MetamAdapter().collect(ctx({ limits: { minRequestIntervalMs: 0, maxRequestsPerRun: 3 } }), { since: null, lastSyncAt: null });
    expect(r.requests).toBe(3);
    expect(r.readings).toHaveLength(0); // login, fuso e listagem gastaram as 3
    expect(r.warnings?.[0]).toMatch(/limite de 3 chamadas/);
  });

  it('teste de conexão mostra o que foi verificado', async () => {
    mode = 'ok';
    const r = await new MetamAdapter().testConnection(ctx());
    expect(r.checks[0]).toBe('Login aceito pela Metam');
    expect(r.checks[1]).toBe('Datas da Metam lidas no fuso America/Sao_Paulo');
    expect(r.checks[2]).toBe('2 local(is) visível(is) para este usuário, 1 sem comunicação');
    expect(r.checks[3]).toMatch(/Cisterna Bloco A.*5 entrada\(s\)/);
    expect(r.health?.status).toBe('ok');
  });

  it('erros claros: login errado, sem credenciais e HTTP 429', async () => {
    mode = 'ok';
    await expect(new MetamAdapter().testConnection(ctx({}, 'outro@x.com'))).rejects.toThrow(/recusou o login \(E-mail incorreto\(a\)\)/);
    await expect(new MetamAdapter().collect({ ...ctx(), credentials: {} }, { since: null, lastSyncAt: null })).rejects.toThrow(/e-mail e a senha/);
    mode = 'throttle';
    await expect(new MetamAdapter().collect(ctx(), { since: null, lastSyncAt: null })).rejects.toBeInstanceOf(ProviderRateLimitError);
    mode = 'ok';
  });
});

import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isAllowedWrite, resetMetamTokenCache } from './adapters/metam/metam-client.js';
import { MetamActionsService } from './metam-actions.service.js';

// Respostas no formato real da Metam (valores trocados).
const rule = {
  client_id: 20,
  location_id: 72,
  equipment_imei: 'RB56',
  description: 'CUIDADO TRANSBORDO',
  severity: 'critical',
  tolerance_to_alert_in_seconds: 0,
  notify_via: 'push',
  alert_settings: { alert_type: 'conditional', conditions: [{ id: 1, value: '2.85', field_name: 'input4a20_1', condition_type: 'ge', tolerance: 0 }], metric_lite_alert_severity: 'overflow' },
  notified_user_ids: [2020],
  allowed_days: ['Todos os Dias'],
  week_days: [],
  time_intervals: [],
  widget_id: 13821,
  reservoir_alert_type: 'overflow',
  active: true,
};
const input = {
  id: 4405,
  description: 'Torre Azul 1',
  channel: 1,
  min_value: 0,
  max_value: 10,
  reverse: 0,
  signal_4a20: { id: 1, description: 'Nível' },
  unit: { id: 3, description: 'mca' },
  what_is_measured: { id: 2, name: { pt: 'Agua' } },
  used_for_consumption: false,
  prefix: null,
  reservoir_height: 3,
  reservoir_capacity_in_liters: 180000,
};

describe('Metam: o que o SigmaPi pode alterar', () => {
  it('só as rotas de escrita da lista passam', () => {
    expect(isAllowedWrite('PUT', '/equipment/RB56/relay')).toBe(true);
    expect(isAllowedWrite('PUT', '/alert/12330')).toBe(true);
    expect(isAllowedWrite('DELETE', '/alert/12330')).toBe(false);
    expect(isAllowedWrite('DELETE', '/equipment/RB56')).toBe(false);
    expect(isAllowedWrite('POST', '/equipment-command/RB56/soft-reset')).toBe(false);
    expect(isAllowedWrite('PUT', '/alert/1/../../user/5')).toBe(false);
  });

  const svc = new MetamActionsService(null as never, null as never, null as never, null as never);

  it('regra de alerta: devolve a regra inteira só com o que mudou', () => {
    const body = svc.ruleBody(rule, { value: 2.7, active: false });
    expect(body).toEqual({
      location_id: 72,
      description: 'CUIDADO TRANSBORDO',
      severity: 'critical',
      tolerance_to_alert_in_seconds: 0,
      notify_via: 'push',
      alert_settings: { ...rule.alert_settings, conditions: [{ ...rule.alert_settings.conditions[0], value: 2.7 }] },
      notified_user_ids: [2020],
      allowed_days: ['Todos os Dias'],
      week_days: [],
      time_intervals: [],
      widget_id: 13821,
      reservoir_alert_type: 'overflow',
      active: false,
    });
    expect(() => svc.ruleBody(rule, { timeWithoutCommunication: 30 })).toThrow(/falta de comunicação/);
  });

  it('entrada analógica: monta o cadastro com os ids de unidade e sinal', () => {
    expect(svc.inputBody(input, { capacityLiters: 200000 })).toEqual({
      description: 'Torre Azul 1',
      channel: 1,
      min_value: 0,
      max_value: 10,
      reverse: 0,
      unit_id: 3,
      signal_4a20_id: 1,
      measurement_id: 2,
      used_for_consumption: false,
      prefix: null,
      reservoir_height: 3,
      reservoir_capacity_in_liters: 200000,
    });
  });
});

describe('Metam: ações contra um servidor falso', () => {
  let server: Server;
  let baseUrl = '';
  const calls: { method: string; url: string; body: unknown }[] = [];
  const meta: Record<string, Record<string, unknown>> = {};

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const url = new URL(req.url!, 'http://x');
        const body = raw ? JSON.parse(raw) : null;
        res.setHeader('content-type', 'application/json');
        if (url.pathname === '/api/auth/login') return res.end(JSON.stringify({ access_token: 'h.eyJleHAiOjQxMDI0NDQ4MDB9.s' }));
        calls.push({ method: req.method!, url: url.pathname, body });
        const p = url.pathname.replace(/^\/api/, '');
        if (p === '/last-report/72') return res.end(JSON.stringify({ equipment_outputs: [{ status: false }, { status: true }] }));
        if (p === '/equipment/RB56/analogic-input') return res.end(JSON.stringify([input]));
        if (p === '/alert') return res.end(JSON.stringify({ data: [{ id: 12330, widget_id: 13821, reservoir_alert_type: 'overflow', equipment_imei: 'RB56' }, { id: 12331, widget_id: 13821, reservoir_alert_type: 'danger', equipment_imei: 'RB56' }] }));
        if (p === '/alert/12330') return res.end(JSON.stringify(rule));
        if (p === '/alert/12331') return res.end(JSON.stringify({ ...rule, description: 'CUIDADO CRÍTICO', reservoir_alert_type: 'danger', alert_settings: { ...rule.alert_settings, conditions: [{ ...rule.alert_settings.conditions[0], value: '0.9', condition_type: 'lt' }] } }));
        if (p === '/location/72/received-alerts') return res.end(JSON.stringify({ received_alerts: [{ id: 12330, alert_uuid: 'u1', last_status: 'new' }] }));
        if (req.method !== 'GET') return res.end(JSON.stringify({ message: 'ok' }));
        res.writeHead(404).end('{}');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  beforeEach(() => {
    calls.length = 0;
    resetMetamTokenCache();
  });

  const location = { id: 'loc', connectionId: 'c1', externalId: 'loc-72', name: 'Torre Azul', metadata: { provider: 'metam', locationId: 72, imei: 'RB56', clientId: 20 } };
  const sensor = { id: 'sen', connectionId: 'c1', externalId: 'loc-72-ai-4405', name: 'Torre Azul 1', metadata: { provider: 'metam', locationId: 72, inputId: 4405 } };
  const build = (reservoir?: Record<string, unknown>) =>
    new MetamActionsService(
      {
        loadWithSecrets: async () => ({ id: 'c1', providerCode: 'metam', settings: { limits: { minRequestIntervalMs: 0 } }, credentials: { username: 'a@b.c', password: 'x', baseUrl } }),
      } as never,
      {
        findOne: async (id: string) => (id === 'sen' ? sensor : location),
        resolveExternalIds: async () => new Map([['loc-72', location]]),
        upsertFromProvider: async (_c: string, list: { externalId: string; metadata: Record<string, unknown> }[]) => list.forEach((d) => (meta[d.externalId] = d.metadata)),
      } as never,
      { findOne: async () => reservoir, findAll: async () => [] } as never,
      { get: async () => ({ id: 'a1', code: 'metam_u1', deviceId: 'loc' }) } as never,
    );

  it('liga um relé mandando o estado de todos e registra quem fez', async () => {
    const r = await build().setRelay('loc', 1, true, { name: 'Ana Souza' });
    expect(r.relays).toEqual([true, true]);
    expect(calls.at(-1)).toEqual({ method: 'PUT', url: '/api/equipment/RB56/relay', body: [true, true] });
    expect((meta['loc-72'].actionLog as { by: string; action: string }[])[0]).toMatchObject({ by: 'Ana Souza', action: 'relé ligado', channel: 1 });
  });

  it('envia o reservatório: capacidade/altura na entrada e faixas convertidas para mca nas regras', async () => {
    const res = { id: 'r1', name: 'Torre Azul 1', deviceId: 'sen', capacityLiters: 200000, heightCm: 300, minLevelPercent: 60, maxLevelPercent: 90, settings: { criticalLevelPercent: 25, overflowLevelPercent: 97 }, providerData: { widgetId: 13821 } };
    const r = await build(res).pushReservoir('r1', { name: 'Ana Souza' });
    const writes = calls.filter((c) => c.method !== 'GET');
    expect(writes.map((w) => `${w.method} ${w.url}`)).toEqual(['PUT /api/equipment/RB56/analogic-input/4405', 'PUT /api/alert/12330', 'PUT /api/alert/12331']);
    expect(writes[0].body).toMatchObject({ reservoir_capacity_in_liters: 200000, reservoir_height: 3 });
    expect((writes[1].body as typeof rule).alert_settings.conditions[0].value).toBe(2.91);
    expect((writes[2].body as typeof rule).alert_settings.conditions[0]).toMatchObject({ value: 0.75, condition_type: 'lt' });
    expect(r.changes).toHaveLength(3);
  });

  it('alerta da Metam: marca visto, encerra e comenta pela regra', async () => {
    await build().alertAction('a1', { seen: true, status: 'finished', comment: 'Bomba religada' }, { name: 'Ana Souza' });
    expect(calls.filter((c) => c.method !== 'GET').map((w) => [w.method, w.url, w.body])).toEqual([
      ['PATCH', '/api/location/received-alerts/u1', null],
      ['PATCH', '/api/alert/received-status/12330', { status: 'finished' }],
      ['POST', '/api/alert/12330/comment', { comment: 'Bomba religada' }],
    ]);
  });
});

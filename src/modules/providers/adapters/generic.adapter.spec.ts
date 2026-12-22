import { createHmac } from 'node:crypto';
import { createServer, IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ProviderContext } from '../provider-adapter.interface.js';
import { GenericAdapter } from './generic.adapter.js';

/** Servidor falso de um fornecedor: login, lista paginada, consulta por medidor, CSV e limite de chamadas. */
let server: Server;
let base = '';
let calls: string[] = [];
let logins = 0;
let rejectToken = '';
const now = Date.now();
const iso = (hoursAgo: number) => new Date(now - hoursAgo * 3600_000).toISOString();

async function readBody(req: IncomingMessage) {
  let s = '';
  for await (const c of req) s += c;
  return s;
}

beforeAll(async () => {
  process.env.ALLOW_PRIVATE_PROVIDER_HOSTS = 'true';
  server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://x');
    const body = await readBody(req);
    calls.push(`${req.method} ${req.url}`);
    const json = (o: unknown, status = 200, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(o));
    };
    if (url.pathname === '/login') {
      const { u, p } = JSON.parse(body);
      if (u !== 'ana' || p !== 'se"nha') return json({}, 401);
      return json({ auth: { jwt: `t${++logins}` } });
    }
    if (url.pathname === '/lista') {
      const token = req.headers.authorization ?? '';
      if (!token.startsWith('Bearer t') || token === rejectToken) return json({}, 401);
      const page = Number(url.searchParams.get('p'));
      return json({ itens: page <= 2 ? [{ id: `M${page}`, em: iso(page), m3: page * 10 }] : [] });
    }
    if (url.pathname === '/medidores') return json([{ sn: 'A' }, { sn: 'B/1' }]);
    if (url.pathname.startsWith('/medidor/')) return json({ quando: iso(1), total: '5,5' });
    if (url.pathname === '/proxima') return json({ d: [{ id: url.searchParams.get('c') ?? 'inicio', v: 1 }], next: url.searchParams.get('c') ? null : '/proxima?c=2' });
    if (url.pathname === '/csv') return res.end('serie;data;leitura\nC1;22/12/2025 08:00;1.234,5\n');
    if (url.pathname === '/fora') return res.writeHead(302, { location: 'http://169.254.169.254/' }).end();
    if (url.pathname === '/limite') return json({}, 429, { 'retry-after': '120' });
    if (url.pathname === '/mesma') return json([{ id: 'X', v: 1 }]);
    return json({ erro: 'nada' }, 404);
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  delete process.env.ALLOW_PRIVATE_PROVIDER_HOSTS;
  server.close();
});
beforeEach(() => {
  calls = [];
});

const adapter = new GenericAdapter();
let n = 0;
async function ctx(http: object, map: object | undefined, credentials: Record<string, string> = {}): Promise<ProviderContext> {
  const settings = await adapter.prepareSettings({ baseUrl: base, generic: { http, map } });
  return { connection: { id: `c${++n}`, webhookSecret: 'seg' } as never, credentials, settings };
}
const none = { since: null, lastSyncAt: null };

describe('GenericAdapter: API', () => {
  const map = { list: 'itens', deviceId: 'id', time: 'em', values: [{ path: 'm3', metric: 'volume' }] };
  const login = { type: 'login', tokenUrl: '/login', loginBody: '{"u":"{{usuario}}","p":"{{senha}}"}', tokenPath: 'auth.jwt' };

  it('faz login, percorre as páginas e renova o token recusado', async () => {
    const c = await ctx({ auth: login, readings: { path: '/lista?p={{pagina}}&de={{inicio|data_hora}}' } }, map, { username: 'ana', password: 'se"nha' });
    const r = await adapter.collect(c, none);
    expect(r.readings.map((x) => [x.externalDeviceId, x.value])).toEqual([['M1', 10], ['M2', 20]]);
    expect(calls[1]).toMatch(/^GET \/lista\?p=1&de=\d{4}-\d\d-\d\d%20\d\d%3A\d\d%3A\d\d$/);
    rejectToken = `Bearer t${logins}`;
    expect((await adapter.collect(c, none)).readings).toHaveLength(2);
    rejectToken = '';
    const wrong = await ctx({ auth: login, readings: { path: '/lista?p={{pagina}}' } }, map, { username: 'ana', password: 'x' });
    await expect(adapter.collect(wrong, none)).rejects.toThrow(/Login recusado/);
  });

  it('consulta um medidor por vez, com o ID na URL', async () => {
    const c = await ctx({ devices: { path: '/medidores', deviceId: 'sn' }, readings: { path: '/medidor/{{dispositivo}}' } }, { deviceId: '$dispositivo', time: 'quando', values: [{ path: 'total', metric: 'volume' }] });
    const r = await adapter.collect(c, none);
    expect(r.readings.map((x) => [x.externalDeviceId, x.value])).toEqual([['A', 5.5], ['B/1', 5.5]]);
    expect(calls).toContain('GET /medidor/B%2F1');
    expect((await adapter.testConnection(c)).checks[1]).toMatch(/1 leitura/);
  });

  it('segue a próxima página, lê CSV e não repete a mesma resposta', async () => {
    const m = { list: 'd', deviceId: 'id', values: [{ path: 'v', metric: 'volume' }] };
    const next = await adapter.collect(await ctx({ readings: { path: '/proxima', nextPath: 'next' } }, m), none);
    expect(next.devices.map((d) => d.externalId)).toEqual(['inicio', '2']);
    const csv = await adapter.collect(await ctx({ readings: { path: '/csv' } }, { deviceId: 'serie', time: 'data', values: [{ path: 'leitura', metric: 'volume' }] }), none);
    expect(csv.readings[0].value).toBe(1234.5);
    await adapter.collect(await ctx({ readings: { path: '/mesma?p={{pagina}}' } }, { ...m, list: '' }), none);
    expect(calls.filter((c) => c.includes('/mesma'))).toHaveLength(2);
  });

  it('explica os erros sem mostrar a chave', async () => {
    const auth = { type: 'query', name: 'api_key' };
    const go = async (path: string) => adapter.collect(await ctx({ auth, readings: { path } }, map, { token: 'SEGREDO' }), none).catch((e: Error) => e);
    const notFound = (await go('/nada')) as Error;
    expect(notFound.message).toMatch(/HTTP 404 em \/nada/);
    expect(notFound.message).not.toContain('SEGREDO');
    expect(((await go('/fora')) as Error).message).toMatch(/redirecionou/);
    const limit = (await go('/limite')) as Error & { retryAt: Date };
    expect(limit.retryAt.getTime()).toBeGreaterThan(Date.now() + 100_000);
    await expect(adapter.collect(await ctx({ readings: { path: '/mesma' } }, undefined), none)).rejects.toThrow(/mapeamento/);
  });
});

describe('GenericAdapter: webhook', () => {
  const make = (webhook: object) => ({ connection: { id: 'w', webhookSecret: 'seg' }, credentials: {}, settings: { generic: { webhook } } }) as unknown as ProviderContext;
  const req = (headers = {}, query = {}) => ({ headers, query, body: {}, rawBody: Buffer.from('{"a":1}') });
  it('aceita o segredo no cabeçalho, na URL ou como assinatura', () => {
    expect(adapter.verifyWebhook(make({ auth: 'header' }), req({ 'x-webhook-token': 'seg' }))).toBe(true);
    expect(adapter.verifyWebhook(make({ auth: 'header', header: 'Authorization' }), req({ authorization: 'Bearer seg' }))).toBe(true);
    expect(adapter.verifyWebhook(make({ auth: 'header' }), req({}, { token: 'seg' }))).toBe(false);
    expect(adapter.verifyWebhook(make({ auth: 'url' }), req({}, { token: 'seg' }))).toBe(true);
    expect(adapter.verifyWebhook(make({ auth: 'url' }), req({}, { token: ['seg'] }))).toBe(false);
    const sig = createHmac('sha256', 'seg').update('{"a":1}').digest('hex');
    expect(adapter.verifyWebhook(make({ auth: 'hmac' }), req({ 'x-signature': `sha256=${sig}` }))).toBe(true);
    expect(adapter.verifyWebhook(make({ auth: 'hmac' }), req({ 'x-signature': 'outra' }))).toBe(false);
  });
});

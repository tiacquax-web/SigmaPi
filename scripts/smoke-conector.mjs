// Teste de fumaça do conector configurável (usado no CI): webhook, planilha, última mensagem,
// bloqueio da rede interna e isolamento entre empresas.
import assert from 'node:assert/strict';

const API = process.env.API ?? 'http://localhost:3000/api';
const KEY = process.env.ADMIN_API_KEY;
if (!KEY) throw new Error('defina ADMIN_API_KEY');

async function call(headers, method, path, body, expected) {
  const res = await fetch(`${API}${path}`, { method, headers: { ...headers, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await res.text();
  if (expected) {
    assert.equal(res.status, expected, `${method} ${path}: ${text}`);
    return text;
  }
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : undefined;
}

async function company() {
  const slug = `conector-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const login = { email: `${slug}@example.com`, password: 'senha-smoke-123' };
  await call({ 'x-admin-key': KEY }, 'POST', '/platform/tenants', { name: slug, slug, adminName: 'Teste', adminEmail: login.email, adminPassword: login.password });
  const { token } = await call({}, 'POST', '/auth/login', login);
  return { authorization: `Bearer ${token}` };
}
const a = await company();
const b = await company();

const providers = await call(a, 'GET', '/admin/providers');
assert.ok(providers.some((p) => p.code === 'generico'));

// 1. Conexão salva sem mapeamento: guarda a mensagem para mapear depois.
const conn = await call(a, 'POST', '/admin/connections', { providerCode: 'generico', name: 'Marca nova', webhookSecret: 'segredo', settings: { generic: { webhook: { auth: 'header' } }, desconhecida: 1 } });
assert.equal(conn.settings.desconhecida, undefined);
assert.equal(conn.webhookSecret, undefined);
const at = (min) => new Date(Date.now() - min * 60_000).toISOString();
const body = { dados: [{ serie: 'S-1', quando: at(30), litros: '1500,5', vazamento: true }, { serie: 'S-2', quando: at(30), litros: 2000 }] };
const hook = `/integrations/webhooks/${conn.id}`;
await call({ 'x-webhook-token': 'errado' }, 'POST', hook, body, 401);
assert.equal((await call({ 'x-webhook-token': 'segredo' }, 'POST', hook, body)).accepted, 0);
const { message } = await call(a, 'GET', `/admin/connectors/${conn.id}/last-message`);
assert.deepEqual(message.payload, body);
await call(b, 'GET', `/admin/connectors/${conn.id}/last-message`, undefined, 404);

// 2. Sugestão, prévia e mapeamento salvo.
const sug = await call(a, 'POST', '/admin/connectors/preview', { sample: message.payload });
assert.equal(sug.map.list, 'dados');
assert.equal(sug.map.deviceId, 'serie');
const map = { ...sug.map, time: 'quando', alarms: [{ path: 'vazamento', message: 'Vazamento', severity: 'critical' }] };
const pre = await call(a, 'POST', '/admin/connectors/preview', { sample: body, map });
assert.equal(pre.result.readings, 2);
assert.equal(pre.result.items[0].value, 1.5005);
await call(a, 'PATCH', `/admin/connections/${conn.id}`, { settings: { generic: { webhook: { auth: 'header' }, map } } });
assert.deepEqual(await call({ 'x-webhook-token': 'segredo' }, 'POST', hook, body), { accepted: 2, inserted: 2 });
assert.equal((await call({ 'x-webhook-token': 'segredo' }, 'POST', hook, body)).inserted, 0);
const devices = (await call(a, 'GET', '/admin/devices')).items;
assert.deepEqual(devices.map((d) => [d.externalId, d.kind, d.status]).sort(), [['S-1', 'meter', 'online'], ['S-2', 'meter', 'online']]);
const alerts = await call(a, 'GET', '/admin/alerts');
assert.equal((alerts.items ?? alerts).filter((x) => x.message === 'Vazamento').length, 1);

// 3. Planilha de qualquer modelo.
const sheet = await call(a, 'POST', '/admin/connections', { providerCode: 'generico', name: 'Planilhas', settings: { generic: {} } });
const rows = [{ 'N. Série': 'P-1', 'Leit. Atual': '1.234,5', Data: '20/12/2026' }, { 'N. Série': '', 'Leit. Atual': '1.234,5', Data: '' }];
const rmap = { deviceId: 'N. Série', time: 'Data', values: [{ path: 'Leit. Atual', metric: 'volume' }] };
const imp = await call(a, 'POST', `/admin/connectors/${sheet.id}/rows`, { rows, map: rmap });
assert.equal(imp.inserted, 1);
assert.match(imp.warnings[0], /sem identificação/);
await call(b, 'POST', `/admin/connectors/${sheet.id}/rows`, { rows, map: rmap }, 404);

// 4. O servidor não serve de ponte para a rede interna.
const http = { readings: { path: '/' } };
for (const baseUrl of ['http://localhost:5432', 'http://169.254.169.254', 'http://[::ffff:127.0.0.1]:3000']) {
  assert.match(await call(a, 'POST', '/admin/connectors/sample', { settings: { baseUrl, generic: { http } } }, 400), /rede interna/);
}
await call(a, 'POST', '/admin/connections', { providerCode: 'generico', name: 'Interna', settings: { mqtt: { url: 'mqtt://127.0.0.1', topics: ['#'] }, generic: {} } }, 400);

console.log('conector configurável: ok');

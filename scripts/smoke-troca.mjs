// Teste de fumaça da troca de medidor (usado no CI): cria uma empresa, simula leituras do medidor
// antigo e do novo e confere que o consumo do período sai certo em todas as consultas e na API v1.
import assert from 'node:assert/strict';

const API = process.env.API ?? 'http://localhost:3000/api';
const KEY = process.env.ADMIN_API_KEY;
if (!KEY) throw new Error('defina ADMIN_API_KEY');
const slug = `troca-${Date.now()}`;
const DAY = 86400_000;
const now = Date.now();
const at = (daysAgo) => new Date(now - daysAgo * DAY).toISOString();

let headers = { 'x-admin-key': KEY };
async function call(method, path, body, expected) {
  const res = await fetch(`${API}${path}`, { method, headers: { ...headers, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await res.text();
  if (expected) return assert.equal(res.status, expected, `${method} ${path}: ${text}`);
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : undefined;
}
const get = (p) => call('GET', p);
const post = (p, b, e) => call('POST', p, b, e);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.0011, `${msg}: esperado ${b}, veio ${a}`);

await post('/platform/tenants', { name: slug, slug, adminName: 'Teste', adminEmail: `${slug}@example.com`, adminPassword: 'senha-smoke-123' });
const { token } = await post('/auth/login', { email: `${slug}@example.com`, password: 'senha-smoke-123' });
headers = { authorization: `Bearer ${token}` };

const conn = await post('/admin/connections', {
  name: 'Troca',
  providerCode: 'grouplink',
  settings: { webhookAuth: 'none', fieldMap: { list: 'data', deviceId: 'deviceId', time: 'timestamp', metric: 'type', value: 'value', unit: 'unit' } },
});
const send = (deviceId, points, type = 'volume') =>
  post(`/integrations/webhooks/${conn.id}`, { data: points.map(([d, value]) => ({ deviceId, type, value, unit: 'm3', timestamp: at(d) })) });

await send('VELHO', [[12, 99], [9.01, 100], [6, 105], [5.5, 106]]);
await send('NOVO', [[20, 500], [4, 30], [1, 90]]); // 500: teste de bancada, antes de instalar
const devices = (await get('/admin/devices')).items;
const dev = (ext) => devices.find((d) => d.externalId === ext).id;

const condo = await post('/admin/condominiums', { name: 'Cond Troca' });
const meter = await post('/admin/meters', { code: 'VELHO', name: 'VELHO', deviceId: dev('VELHO') });
const unit = await post(`/admin/condominiums/${condo.id}/units`, { number: '101', meterIds: [meter.id] });

const period = `from=${at(9)}&to=${at(0)}`;
const row = async (number) => (await get(`/admin/condominiums/${condo.id}/consumption?${period}`)).rows.find((r) => r.unidade === number);
const unitTotal = async (id) => {
  const m = (await get(`/admin/units/${id}/consumption?${period}`)).meters[0];
  return { total: m.consumption, series: m.series.reduce((s, p) => s + p.consumption, 0) };
};

const body = { replacedAt: at(5), code: 'NOVO', deviceId: dev('NOVO'), multiplier: 0.1, oldFinalReading: 107, newInitialReading: 2, reason: 'Travado' };
await post(`/admin/meters/${meter.id}/replacements`, { ...body, oldFinalReading: 50 }, 400); // menor que a última recebida
await post(`/admin/meters/${meter.id}/replacements`, { ...body, replacedAt: new Date(now + DAY).toISOString() }, 400);
const done = await post(`/admin/meters/${meter.id}/replacements`, body);
assert.equal(done.meter.code, 'NOVO');
assert.deepEqual(done.warnings, []);

async function checkUnit101() {
  const r = await row('101');
  near(r.consumo, 14, 'consumo com troca'); // 100→107 no antigo + 2→9 no novo
  near(r.leitura_inicial, 100, 'leitura inicial do antigo');
  near(r.leitura_final, 9, 'leitura final do novo');
  assert.equal(r.situacao, 'ok');
  assert.equal(r.trocas.length, 1);
  const u = await unitTotal(unit.id);
  near(u.total, 14, 'consumo da unidade');
  near(u.series, 14, 'soma da série diária');
  for (const bucket of ['1 hour', '1 day']) {
    const rep = await get(`/admin/reports/consumption?${period}&bucket=${encodeURIComponent(bucket)}`);
    near(rep.totals.find((t) => t.meterId === meter.id).total, 14, `relatório por ${bucket}`);
  }
}
await checkUnit101();
const csv = await fetch(`${API}/admin/condominiums/${condo.id}/consumption?${period}&format=csv`, { headers }).then((r) => r.text());
assert.match(csv, /VELHO \(107\) → NOVO \(2\)/);

// Leitura manual anterior à troca corrige o medidor antigo (e não o novo).
await post(`/admin/condominiums/${condo.id}/manual-readings`, { readings: [{ meterId: meter.id, time: at(9.005), value: 101 }] });
near((await row('101')).consumo, 13, 'consumo após corrigir a leitura inicial');
await post(`/admin/condominiums/${condo.id}/manual-readings`, { readings: [{ meterId: meter.id, time: at(9.005), value: 100 }] });

// O rádio antigo vai para outra unidade: cada uma fica só com o próprio consumo.
const second = await post('/admin/meters', { code: 'M-102', name: 'M-102', deviceId: dev('VELHO') });
const unit2 = await post(`/admin/condominiums/${condo.id}/units`, { number: '102', meterIds: [second.id] });
await send('VELHO', [[3, 107], [2, 110]]);
near((await row('102')).consumo, 3, 'rádio reaproveitado');
await checkUnit101();
await call('DELETE', `/admin/meters/${meter.id}/replacements/${done.replacement.id}`, undefined, 400); // o rádio antigo está em uso

// Medidor novo no mesmo rádio, sem informar a leitura de retirada: vale a última recebida.
const same = await post(`/admin/meters/${second.id}/replacements`, { replacedAt: at(1.5), code: 'M-102B', newInitialReading: 0 });
near(same.replacement.oldFinalReading, 110, 'leitura de retirada automática');
await send('VELHO', [[1, 4]]);
near((await row('102')).consumo, 7, 'mesmo rádio em medidor novo');
near((await unitTotal(unit2.id)).series, 7, 'série com o mesmo rádio');

// Desfazer volta ao aparelho anterior.
const back = await call('DELETE', `/admin/meters/${second.id}/replacements/${same.replacement.id}`);
assert.equal(back.code, 'M-102');
assert.equal((await get(`/admin/meters/${second.id}/replacements`)).length, 0);

// Demais telas que usam o consumo respondem com a série emendada.
const iso = (d) => at(d).slice(0, 10);
const cmp = await get(`/admin/reports/compare?kind=meter&periods=${iso(9)}..${iso(0)}&ids=${meter.id}`);
near(cmp.items[0].totals[0], 14, 'comparar consumo');
const an = await get(`/admin/insights/analysis?${period}&condominiumId=${condo.id}`);
near(an.ranking.find((r) => r.meterId === meter.id).total, 14, 'análises');

// API pública: condomínios, unidades e consumo, com escopo próprio e isolados por empresa.
const v1 = async (key, path) => {
  const res = await fetch(`${API}/v1${path}`, { headers: { 'x-api-key': key } });
  const text = await res.text();
  return { status: res.status, body: res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
};
const { key } = await post('/admin/api-keys', { name: 'ERP', scopes: ['condominiums:read', 'reports:read'] });
const { key: semEscopo } = await post('/admin/api-keys', { name: 'Só medidores', scopes: ['devices:read'] });
await call('PATCH', `/admin/units/${unit.id}`, { externalCode: 'ERP-101', responsibleName: 'Ana' });
const list = (await v1(key, '/condominiums')).body;
assert.equal(list.length, 1);
assert.equal(list[0].unitCount, 2);
assert.equal(list[0].settings, undefined);
const found = (await v1(key, `/condominiums/${condo.id}/units?externalCode=ERP-101`)).body;
assert.equal(found.length, 1);
assert.equal(found[0].meters[0].code, 'NOVO');
const apiRows = (await v1(key, `/condominiums/${condo.id}/consumption?${period}`)).body.rows;
near(apiRows.find((r) => r.codigo_unidade === 'ERP-101').consumo, 14, 'consumo na API');
near((await v1(key, `/units/${unit.id}/consumption?${period}`)).body.meters[0].consumption, 14, 'consumo da unidade na API');
assert.match((await v1(key, `/condominiums/${condo.id}/consumption?${period}&format=csv`)).body, /troca_medidor/);
assert.equal((await v1(key, `/condominiums/${condo.id}`)).body.name, 'Cond Troca');
assert.equal((await v1(key, `/condominiums/${condo.id}/branding`)).status, 200);
assert.equal((await v1(key, `/condominiums/${condo.id}/reservoirs`)).status, 200);
assert.equal((await v1(key, `/condominiums/${condo.id}/consumption?from=2026-02-31`)).status, 400);
assert.equal((await v1(semEscopo, '/condominiums')).status, 403);
assert.equal((await v1(semEscopo, `/meters/${meter.id}/replacements`)).body.length, 1);
headers = { 'x-admin-key': KEY };
const { key: outra } = await post('/admin/api-keys', { name: `Outra empresa ${slug}`, scopes: ['condominiums:read', 'reports:read'] });
for (const p of [`/condominiums/${condo.id}`, `/units/${unit.id}`, `/units/${unit.id}/consumption`, `/condominiums/${condo.id}/consumption`]) {
  assert.equal((await v1(outra, p)).status, 404, `isolamento em ${p}`);
}

console.log('troca de medidor e API de condomínios: ok');

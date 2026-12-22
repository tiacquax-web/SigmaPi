// Teste de fumaça da cobrança individual (usado no CI): calcula um ciclo com leituras simuladas,
// confere trava, documentos, média e que outra empresa não enxerga nada.
import assert from 'node:assert/strict';

const API = process.env.API ?? 'http://localhost:3000/api';
const KEY = process.env.ADMIN_API_KEY;
if (!KEY) throw new Error('defina ADMIN_API_KEY');
const slug = `cobranca-${Date.now()}`;
const DAY = 86400_000;
const now = Date.now();
const at = (daysAgo) => new Date(now - daysAgo * DAY).toISOString();

let headers = { 'x-admin-key': KEY };
async function call(method, path, body, expected) {
  const res = await fetch(`${API}${path}`, { method, headers: { ...headers, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  if (res.ok && !expected && !res.headers.get('content-type')?.includes('json')) return Buffer.from(await res.arrayBuffer());
  const text = await res.text();
  if (expected) return assert.equal(res.status, expected, `${method} ${path}: ${text}`);
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : undefined;
}

await call('POST', '/platform/tenants', { name: slug, slug, adminName: 'Teste', adminEmail: `${slug}@example.com`, adminPassword: 'senha-smoke-123' });
const { token } = await call('POST', '/auth/login', { email: `${slug}@example.com`, password: 'senha-smoke-123' });
headers = { authorization: `Bearer ${token}` };

const conn = await call('POST', '/admin/connections', {
  name: 'Cobrança',
  providerCode: 'grouplink',
  settings: { webhookAuth: 'none', fieldMap: { list: 'data', deviceId: 'deviceId', time: 'timestamp', metric: 'type', value: 'value', unit: 'unit' } },
});
// 101 e 102 medem os dois ciclos; 103 para de enviar no segundo.
const readings = { 101: [[60.1, 100], [30.1, 110], [1.1, 118]], 102: [[60.1, 200], [30.1, 220], [1.1, 236]], 103: [[60.1, 50], [30.1, 60]] };
const data = Object.entries(readings).flatMap(([n, list]) => list.map(([d, value]) => ({ deviceId: `COB-${n}`, type: 'volume', value, unit: 'm3', timestamp: at(d) })));
await call('POST', `/integrations/webhooks/${conn.id}`, { data });
const devices = (await call('GET', '/admin/devices')).items;

const condo = await call('POST', '/admin/condominiums', { name: 'Cond Cobrança' });
for (const number of Object.keys(readings)) {
  const meter = await call('POST', '/admin/meters', { code: `COB-${number}`, name: `COB-${number}`, deviceId: devices.find((d) => d.externalId === `COB-${number}`).id });
  await call('POST', `/admin/condominiums/${condo.id}/units`, { number, meterIds: [meter.id] });
}

const base = `/admin/condominiums/${condo.id}/billing`;
await call('PUT', `${base}/config/water`, { settings: { modality: 'm3_medio', averageBase: 'conta', differenceMode: 'igual', serviceFee: 2 } });
const first = await call('POST', `${base}/cycles`, { utility: 'water', reference: '2026-01', from: at(60), to: at(30), bill: { total: 500, volume: 50 } });
assert.deepEqual(first.lines.map((l) => l.consumption), [10, 20, 10]);
assert.equal(first.totals.charged, 506, 'conta inteira dividida, mais a taxa');
await call('POST', `/admin/billing/cycles/${first.id}/close`, { expectedTotal: 1 }, 409);
await call('POST', `/admin/billing/cycles/${first.id}/close`, { expectedTotal: 506 });
await call('PATCH', `/admin/billing/cycles/${first.id}`, { bill: { total: 1 } }, 409);

const second = await call('POST', `${base}/cycles`, { utility: 'water', reference: '2026-02', from: at(30), to: at(1), bill: { total: 500, volume: 50 } });
await call('POST', `/admin/billing/cycles/${second.id}/close`, { expectedTotal: second.totals.charged }, 400); // 103 sem leitura
const averaged = await call('POST', `/admin/billing/cycles/${second.id}/use-average`, { reason: 'Medidor sem sinal' });
assert.equal(averaged.lines.find((l) => l.unit.number === '103').meters[0].source, 'media');
assert.equal(averaged.totals.charged, 506);
await call('POST', `/admin/billing/cycles/${second.id}/close`, { expectedTotal: 506 });
await call('POST', `/admin/billing/cycles/${first.id}/reopen`, { reason: 'teste' }, 409); // há ciclo posterior fechado

const file = (path) => call('GET', `/admin/billing/cycles/${second.id}/${path}`);
assert.equal((await file('filipetas.pdf')).subarray(0, 5).toString(), '%PDF-');
assert.equal((await file('planilha.xlsx')).subarray(0, 2).toString(), 'PK');
assert.match((await file('administradora')).toString(), /02\/2026/);

// Formato da administradora: nomes próprios de coluna, prévia sem salvar, reaproveitamento e API.
const format = { exportName: 'Sistema X', exportFormat: 'txt', exportSeparator: ',', exportDecimal: '.', exportColumns: [{ key: 'unidade', width: 9, title: 'UNIDADE' }, { key: 'mes', width: 2, title: 'MES' }, { key: 'consumo', width: 9, title: 'CONSUMO' }] };
const preview = await call('POST', `${base}/template/preview-export`, format);
assert.deepEqual([preview.sample, preview.rows.length, preview.rows[1]], [false, 4, ['101', '02', '8.000']]);
await call('PUT', `${base}/template`, { exportIntro: [['x'.repeat(300)]] }, 400);
await call('PUT', `${base}/template`, format);
assert.deepEqual((await call('GET', '/admin/billing/export-formats')).map((f) => f.name), ['Sistema X']);
assert.match((await file('administradora')).toString('latin1'), /^UNIDADE,MES,CONSUMO\r\n101,02,8\.000\r\n/);
await call('PUT', `${base}/template`, { ...format, exportFormat: 'xlsx' });
assert.equal((await file('administradora')).subarray(0, 2).toString(), 'PK');

headers = { 'x-admin-key': KEY };
await call('GET', `/admin/billing/cycles/${second.id}`, undefined, 404);
console.log('cobrança: cálculo, trava, média, documentos e isolamento ok');

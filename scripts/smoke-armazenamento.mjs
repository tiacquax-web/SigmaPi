// Teste de fumaça do armazenamento (usado no CI): repetida entre MQTT e Batch, prazo por integração e
// a garantia principal, que é o consumo sair igual antes e depois de resumir as leituras antigas.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

const API = process.env.API ?? 'http://localhost:3000/api';
const KEY = process.env.ADMIN_API_KEY;
if (!KEY) throw new Error('defina ADMIN_API_KEY');
const db = new pg.Client({
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  user: process.env.DB_USER ?? 'sigmapi',
  password: process.env.DB_PASSWORD ?? 'sigmapi',
  database: process.env.DB_NAME ?? 'sigmapi',
});
await db.connect();

const slug = `espaco-${Date.now()}`;
const admin = { 'x-admin-key': KEY };
let headers = admin;
async function call(method, path, body, expected) {
  const res = await fetch(`${API}${path}`, { method, headers: { ...headers, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await res.text();
  if (expected) return assert.equal(res.status, expected, `${method} ${path}: ${text}`);
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : undefined;
}
const as = async (h, fn) => {
  const prev = headers;
  headers = h;
  try {
    return await fn();
  } finally {
    headers = prev;
  }
};
const count = async (sql, args) => Number((await db.query(`SELECT count(*) AS n FROM readings WHERE ${sql}`, args)).rows[0].n);

await call('POST', '/platform/tenants', { name: slug, slug, adminName: 'Teste', adminEmail: `${slug}@example.com`, adminPassword: 'senha-smoke-123' });
const { token } = await call('POST', '/auth/login', { email: `${slug}@example.com`, password: 'senha-smoke-123' });
headers = { authorization: `Bearer ${token}` };
const conn = await call('POST', '/admin/connections', {
  name: 'Espaço',
  providerCode: 'grouplink',
  settings: { webhookAuth: 'none', fieldMap: { list: 'data', deviceId: 'deviceId', time: 'timestamp', metric: 'type', value: 'value', unit: 'unit' } },
});
const send = (items) => call('POST', `/integrations/webhooks/${conn.id}`, { data: items });
const reading = (time, value, type = 'volume', deviceId = 'M1') => ({ deviceId, type, value, unit: 'm3', timestamp: time });

// 1. A mesma leitura por dois caminhos: com e sem milésimos.
const hour = Math.floor(Date.now() / 3600_000) * 3600_000 - 3600_000;
const t = (ms) => new Date(hour + ms).toISOString();
assert.equal((await send([reading(t(600_400), 900)])).inserted, 1);
assert.equal((await send([reading(t(600_000), 900)])).inserted, 0, 'repetida em até 1 minuto não é gravada');
assert.equal((await send([reading(t(600_000), 900.001)])).inserted, 1, 'valor diferente é gravado');
assert.equal((await send([reading(t(1_200_000), 900.001)])).inserted, 1, 'outra leitura, 10 minutos depois, é gravada');

// 2. Histórico de 100 dias atrás, a cada 10 minutos, com troca de medidor e leitura à mão no meio.
const dev = (await call('GET', '/admin/devices')).items.find((d) => d.externalId === 'M1').id;
const [{ d0 }] = (await db.query(`SELECT date_trunc('day', now() - interval '100 days') AS d0`)).rows;
const at = (days, minutes = 0) => new Date(d0.getTime() + days * 86400_000 + minutes * 60_000).toISOString();
await db.query(
  `INSERT INTO readings (time, device_id, metric, value, unit, raw, received_at)
   SELECT t, $1, m.metric, CASE m.metric WHEN 'volume' THEN round((extract(epoch FROM t - $2::timestamptz) / 86400 * 0.7)::numeric, 3)
                                         WHEN 'level_percent' THEN 50 + 40 * sin(extract(epoch FROM t) / 9000) ELSE 80 END,
          'm3', jsonb_build_object('source', 'mqtt', 'nome', 'x'), t
     FROM generate_series($2::timestamptz, $2::timestamptz + interval '4 days' - interval '10 minutes', interval '10 minutes') t,
          (VALUES ('volume'), ('level_percent'), ('battery'), ('relay_1')) m(metric)`,
  [dev, d0],
);
const manual = at(1, 725);
await db.query(`INSERT INTO readings (time, device_id, metric, value, unit, raw, received_at) VALUES ($1, $2, 'volume', 0.9, 'm3', '{"source":"manual"}', $1)`, [manual, dev]);
const condo = await call('POST', '/admin/condominiums', { name: 'Cond Espaço' });
const meter = await call('POST', '/admin/meters', { code: 'M1', name: 'M1', deviceId: dev });
const unit = await call('POST', `/admin/condominiums/${condo.id}/units`, { number: '101', meterIds: [meter.id] });

const snapshot = async () => {
  const out = [];
  // Início no começo do histórico, meia-noite de Brasília e hora cheia; fim dentro do trecho antigo.
  for (const [from, to] of [[at(0, 180), at(3, 180)], [at(-1), at(2, 180)], [at(1, 180), at(3, 600)]]) {
    const u = await call('GET', `/admin/units/${unit.id}/consumption?from=${from}&to=${to}`);
    out.push(u.meters.map((m) => [m.consumption, m.initial?.value, m.final?.value, m.series.map((s) => s.consumption)]));
  }
  const q = `metric=volume&bucket=1 hour&from=${at(0)}&to=${at(4)}`;
  out.push((await call('GET', `/admin/devices/${dev}/readings?${q}`)).map((p) => [p.time, p.last]));
  return JSON.stringify(out);
};
const before = await snapshot();
const old = `device_id = $1 AND time < now() - interval '90 days'`;
const relays = await count(`${old} AND metric = 'relay_1'`, [dev]);

// 3. Desligada por padrão: rodar não apaga nada.
const total = await count(`device_id = $1`, [dev]);
await as(admin, () => call('POST', '/platform/storage/run'));
assert.equal(await count(`device_id = $1`, [dev]), total, 'limpeza desligada não apaga nada');
const mine = async () => (await as(admin, () => call('GET', '/platform/storage'))).connections.find((c) => c.id === conn.id);
assert.equal((await mine()).enabled, false);

// 4. Só a plataforma mexe no prazo, e nunca abaixo do que o padrão de consumo usa.
await call('GET', '/platform/storage', undefined, 403);
await call('PUT', `/platform/storage/connections/${conn.id}`, { enabled: true, rawDays: 90 }, 403);
await as(admin, () => call('PUT', `/platform/storage/connections/${conn.id}`, { enabled: true, rawDays: 30 }, 400));
await as(admin, () => call('PUT', `/platform/storage/connections/${conn.id}`, { enabled: true, rawDays: 90 }));

// 5. Ligada: resume o que passou do prazo e o consumo continua igual.
const run = await as(admin, () => call('POST', '/platform/storage/run'));
assert.deepEqual(run.errors, []);
assert.ok(run.removed > 0, 'resumiu leituras antigas');
assert.ok((await snapshot()) === before, 'consumo e série por hora iguais antes e depois');
const volumes = await count(`${old} AND metric = 'volume'`, [dev]);
assert.ok(volumes >= 4 * 24 && volumes <= 2 * 4 * 24 + 8, `a última de cada hora e a da hora exata (${volumes})`);
assert.ok((await count(`${old} AND metric = 'battery'`, [dev])) <= 9, 'bateria: uma por dia');
assert.equal(await count(`${old} AND metric = 'relay_1'`, [dev]), relays, 'estado de relé não é resumido');
assert.equal(await count(`device_id = $1 AND time = $2 AND raw IS NOT NULL`, [dev, manual]), 1, 'leitura à mão fica');
assert.equal(await count(`device_id = $1 AND time = $2 AND metric = 'volume'`, [dev, d0]), 1, 'a primeira leitura fica');
assert.equal(await count(`${old} AND metric = 'volume' AND raw->>'source' = 'mqtt'`, [dev]), 0, 'mensagem original sai');
assert.equal((await mine()).removedTotal, run.removed);

// 6. Rodar de novo não apaga mais nada.
assert.equal((await as(admin, () => call('POST', '/platform/storage/run'))).removed, 0);
assert.equal(await snapshot(), before);

// 7. GroupLink com MQTT e arquivo de hora em hora: o arquivo só preenche o que o MQTT não trouxe.
const dir = mkdtempSync(join(tmpdir(), 'gl-'));
const gl = await call('POST', '/admin/connections', { name: 'GL', providerCode: 'grouplink', settings: { batch: { driver: 'local', path: dir } } });
await call('POST', `/admin/connections/${gl.id}/readings`, { readings: ['A', 'B'].map((externalDeviceId) => ({ externalDeviceId, time: t(-7200_000), metric: 'volume', value: 1 })) });
const ids = Object.fromEntries((await call('GET', '/admin/devices?limit=100')).items.filter((d) => d.connectionId === gl.id).map((d) => [d.externalId, d.id]));
await db.query(`INSERT INTO readings (time, device_id, metric, value, raw) VALUES ($1, $2, 'volume', 10, '{"source":"mqtt"}')`, [t(0), ids.A]);
writeFileSync(
  join(dir, 'leituras.csv'),
  ['device_id;channel;reading;reading_date;battery', `A;1;10.02;${t(420_000)};90`, `A;1;10.5;${t(2700_000)};90`, `B;1;5;${t(420_000)};90`].join('\n'),
);
writeFileSync(join(dir, 'alarm.csv'), ['device_id;alarm_code;alarm_date;alarm_criticality', `A;LEAKAGE;${t(420_000)};HIGH`].join('\n'));
const batch = await call('POST', `/admin/connections/${gl.id}/batch/import`);
assert.deepEqual(batch.errors, []);
assert.equal(batch.alarms, 1, 'alarme do arquivo entra');
assert.equal(await count(`device_id = $1 AND metric = 'volume' AND time = $2`, [ids.A, t(420_000)]), 0, 'o MQTT já tinha trazido, mesmo com valor e horário um pouco diferentes');
assert.equal(await count(`device_id = $1 AND metric = 'volume' AND time = $2`, [ids.A, t(2700_000)]), 1, 'sem MQTT há 45 minutos: o arquivo preenche');
assert.equal(await count(`device_id = $1 AND metric = 'volume' AND time = $2`, [ids.B, t(420_000)]), 1, 'medidor que não chega pelo MQTT vem do arquivo');
assert.equal(await count(`device_id = $1 AND metric = 'battery'`, [ids.A]), 2, 'bateria só vem pelo arquivo');
const files = await call('GET', `/admin/connections/${gl.id}/batch/files`);
assert.equal(files.find((f) => f.fileKey === 'leituras.csv').readingsCovered, 1);
await db.end();
console.log(`armazenamento: ${run.removed} leituras antigas resumidas, consumo igual antes e depois`);

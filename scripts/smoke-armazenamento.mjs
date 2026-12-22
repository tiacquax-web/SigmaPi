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

// 4. Só a plataforma mexe no prazo, e nunca abaixo do mínimo.
await call('GET', '/platform/storage', undefined, 403);
await call('PUT', `/platform/storage/connections/${conn.id}`, { enabled: true, rawDays: 90 }, 403);
await as(admin, () => call('PUT', `/platform/storage/connections/${conn.id}`, { enabled: true, rawDays: 29 }, 400));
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

// 7. GroupLink com MQTT e arquivo de hora em hora: o arquivo é o histórico, sem repetir o que o MQTT já trouxe.
const dir = mkdtempSync(join(tmpdir(), 'gl-'));
const gl = await call('POST', '/admin/connections', { name: 'GL', providerCode: 'grouplink', settings: { batch: { driver: 'local', path: dir } } });
await call('POST', `/admin/connections/${gl.id}/readings`, { readings: ['A', 'B'].map((externalDeviceId) => ({ externalDeviceId, time: t(-7200_000), metric: 'volume', value: 1 })) });
const ids = Object.fromEntries((await call('GET', '/admin/devices?limit=100')).items.filter((d) => d.connectionId === gl.id).map((d) => [d.externalId, d.id]));
const mqtt = (time, value) => db.query(`INSERT INTO readings (time, device_id, metric, value, raw) VALUES ($1, $2, 'volume', $3, '{"source":"mqtt"}')`, [time, ids.A, value]);
await mqtt(t(420_300), 10);
await mqtt(t(900_000), 10.1);
writeFileSync(
  join(dir, 'leituras.csv'),
  ['device_id;channel;reading;reading_date;battery', `A;1;10;${t(420_000)};90`, `A;1;10.5;${t(2700_000)};90`, `B;1;5;${t(420_000)};90`].join('\n'),
);
writeFileSync(join(dir, 'alarm.csv'), ['device_id;alarm_code;alarm_date;alarm_criticality', `A;LEAKAGE;${t(420_000)};HIGH`].join('\n'));
const batch = await call('POST', `/admin/connections/${gl.id}/batch/import`);
assert.deepEqual(batch.errors, []);
assert.equal(batch.alarms, 1, 'alarme do arquivo entra');
const volumesOf = async (id) =>
  (await db.query(`SELECT value, coalesce(raw->>'source', 'arquivo') AS source FROM readings WHERE device_id = $1 AND metric = 'volume' AND time >= $2 ORDER BY time`, [id, t(0)])).rows.map((r) => `${r.value} ${r.source}`);
assert.deepEqual(await volumesOf(ids.A), ['10 arquivo', '10.1 mqtt', '10.5 arquivo'], 'a repetida vira do arquivo; o resto do MQTT continua');
assert.deepEqual(await volumesOf(ids.B), ['5 arquivo'], 'medidor que não chega pelo MQTT vem do arquivo');
assert.equal(await count(`device_id = $1 AND metric = 'battery'`, [ids.A]), 2, 'bateria só vem pelo arquivo');
const files = await call('GET', `/admin/connections/${gl.id}/batch/files`);
assert.equal(files.find((f) => f.fileKey === 'leituras.csv').readingsCovered, 1);

// 8. GroupLink com 30 dias: 62 dias de histórico (MQTT a cada 10 min, arquivo aos 20 min de cada hora, falha do
// arquivo e troca de medidor). Padrão, vazamento, análises, consumo e cobrança têm de dar o mesmo com o resumo.
const [{ m0 }] = (await db.query(`SELECT (date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') - interval '62 days') AT TIME ZONE 'America/Sao_Paulo' AS m0`)).rows;
const hourOf = (day, h) => new Date(m0.getTime() + (day * 24 + h) * 3600_000);
const iso = (day, h = 0) => hourOf(day, h).toISOString();
await db.query(`DELETE FROM readings WHERE device_id = ANY($1::uuid[])`, [[ids.A, ids.B]]);
// Consumo com jeito de unidade: varia por hora e dia da semana, e pinga a noite toda.
await db.query(
  `INSERT INTO readings (time, device_id, metric, value, unit, raw, received_at)
   WITH p AS (
     SELECT d, t, sum(0.002 + CASE WHEN extract(hour FROM t AT TIME ZONE 'America/Sao_Paulo') BETWEEN 6 AND 22
                                   THEN 0.004 * (1 + mod(abs(hashtext(d::text || t::text)), 100) / 60.0) * CASE WHEN extract(isodow FROM t) > 5 THEN 1.6 ELSE 1 END
                                   ELSE 0 END) OVER (PARTITION BY d ORDER BY t) AS v
       FROM unnest($1::uuid[]) d, generate_series($2::timestamptz, now() - interval '10 minutes', interval '10 minutes') t)
   SELECT t + s.off, d, 'volume', round((v + 5)::numeric, 3), 'm3', s.raw, t + s.off
     FROM p, (VALUES (interval '7 seconds', '{"source":"mqtt","name":"x"}'::jsonb), (interval '13 seconds', '{"device_id":"A","city":"x"}')) s(off, raw)
    WHERE s.raw ? 'source' OR (extract(minute FROM t) = 20 AND NOT (t >= $3 AND t < $4))`,
  [[ids.A, ids.B], m0, hourOf(10, 0), hourOf(10, 12)],
);
const mk = async (code, number) => {
  const m = await call('POST', '/admin/meters', { code, name: code, deviceId: ids[code] });
  return { m, u: await call('POST', `/admin/condominiums/${condo.id}/units`, { number, meterIds: [m.id] }) };
};
const [a226, b227] = [await mk('A', '226'), await mk('B', '227')];
await db.query(`INSERT INTO devices (connection_id, external_id, name, kind, tenant_id) SELECT connection_id, 'C', 'C', kind, tenant_id FROM devices WHERE id = $1`, [ids.B]);
const [{ c }] = (await db.query(`SELECT id AS c FROM devices WHERE connection_id = $1 AND external_id = 'C'`, [gl.id])).rows;
// O medidor da 227 foi trocado às 10h30 do 21º dia; dali em diante valem as leituras do novo.
const swapAt = new Date(hourOf(20, 10).getTime() + 1800_000);
await db.query(`UPDATE readings SET device_id = $2, value = value - 5 WHERE device_id = $1 AND time > $3`, [ids.B, c, swapAt]);
await call('POST', `/admin/meters/${b227.m.id}/replacements`, { replacedAt: swapAt.toISOString(), code: 'C', deviceId: c, multiplier: 1, newInitialReading: 0 });

const cycle = await call('POST', `/admin/condominiums/${condo.id}/billing/cycles`, { utility: 'water', reference: '2026-01', from: iso(3), to: iso(31), bill: { total: 500, volume: 50 } });
const views = async () => {
  const out = {};
  for (const { m, u } of [a226, b227]) {
    // Dia a dia e ciclos com corte à meia-noite de Brasília.
    for (const [x, y] of [[0, 1], [3, 31], [9, 12], [20, 21], [15, 45], [0, 62]]) {
      const r = await call('GET', `/admin/units/${u.id}/consumption?from=${iso(x)}&to=${iso(y)}`);
      out[`consumo ${m.code} ${x}-${y}`] = r.meters.map((k) => [k.consumption, k.initial, k.final, k.series]);
    }
  }
  await call('POST', '/admin/patterns/learn');
  const rows = (await db.query(`SELECT device_id, status, valid_days, adapted_since, profile FROM device_patterns WHERE device_id = ANY($1::uuid[]) ORDER BY device_id`, [[ids.A, c]])).rows;
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.valid_days >= 50), `padrão usa a janela inteira (${rows.map((r) => r.valid_days)})`);
  out.padrao = rows;
  out.avaliacao = (await db.query(`SELECT evaluation - 'at' - 'evaluatedAt' AS e FROM device_patterns WHERE device_id = ANY($1::uuid[]) ORDER BY device_id`, [[ids.A, c]])).rows;
  out.vazamento = await call('GET', '/admin/insights/leaks');
  assert.equal(out.vazamento.length, 2, 'as duas unidades pingam a noite toda');
  out.fora = await call('GET', '/admin/insights/consumption-anomalies');
  const x = await call('GET', `/admin/insights/analysis?condominiumId=${condo.id}&from=${iso(2)}&to=${iso(32)}`);
  out.analise = x;
  const bill = await call('POST', `/admin/billing/cycles/${cycle.id}/recalculate`);
  out.cobranca = bill.lines.map((l) => [l.unit.number, l.consumption, l.meters.map((k) => [k.initial, k.final, k.consumption])]);
  return out;
};
const clean = (v) => JSON.stringify(v, (k, x) => (['generatedAt', 'learnedAt', 'computedAt'].includes(k) ? undefined : x));
const isMqtt = `device_id = ANY($1::uuid[]) AND raw->>'source' = 'mqtt'`;
const all = [ids.A, ids.B, c];
const fileRows = await count(`device_id = ANY($1::uuid[]) AND raw ? 'device_id'`, [all]);
const viewBefore = await views();
await as(admin, () => call('PUT', `/platform/storage/connections/${gl.id}`, { enabled: true, rawDays: 30 }));
const drop = await as(admin, () => call('POST', '/platform/storage/run'));
assert.deepEqual(drop.errors, []);
assert.ok(drop.removed > 2 * 30 * 100, `descartou o detalhe do MQTT (${drop.removed})`);
const viewAfter = await views();
for (const k of Object.keys(viewBefore)) assert.ok(clean(viewAfter[k]) === clean(viewBefore[k]), `${k}: resultado mudou com o resumo\n${clean(viewBefore[k]).slice(0, 600)}\n${clean(viewAfter[k]).slice(0, 600)}`);
const early = `device_id = ANY($1::uuid[]) AND time < now() - interval '32 days'`;
assert.equal(await count(`${isMqtt} AND time < now() - interval '32 days'`, [all]), 0, 'a mensagem original do MQTT sai');
assert.equal(await count(`device_id = ANY($1::uuid[]) AND (raw ? 'device_id' OR raw->>'source' = 'batch')`, [all]), fileRows, 'as leituras do arquivo ficam');
assert.equal(await count(`device_id = $1 AND time >= $2 AND time < $3`, [ids.A, hourOf(10, 0), hourOf(10, 12)]), 12, 'sem arquivo, fica o resumo por hora do MQTT');
assert.ok((await count(early, [all])) <= 2 * 31 * 48 + 20, 'no máximo duas por hora');
assert.equal(await count(`${isMqtt} AND time > now() - interval '29 days'`, [all]), await count(`${isMqtt} AND time > now() - interval '29 days' AND raw ? 'name'`, [all]), 'os últimos 30 dias ficam inteiros');
assert.equal((await as(admin, () => call('POST', '/platform/storage/run'))).removed, 0, 'rodar de novo não apaga as do arquivo');
await db.end();
console.log(`armazenamento: ${run.removed} leituras resumidas aos 90 dias e ${drop.removed} aos 30; consumo, padrão, vazamento e cobrança iguais`);

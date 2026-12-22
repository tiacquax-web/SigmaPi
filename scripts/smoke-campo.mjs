// Teste de fumaça da leitura em campo (usado no CI): cria uma empresa, envia leituras com foto,
// confere a trava, a fila de conferência, o consumo e a leitura atrasada de antes de uma troca.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const API = process.env.API ?? 'http://localhost:3000/api';
const KEY = process.env.ADMIN_API_KEY;
if (!KEY) throw new Error('defina ADMIN_API_KEY');
const slug = `campo-${Date.now()}`;
const now = Date.now();
const at = (daysAgo) => new Date(now - daysAgo * 86400_000).toISOString();
const photo = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]).toString('base64')}`;

async function call(auth, method, path, body, expected) {
  const res = await fetch(`${API}${path}`, { method, headers: { ...auth, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await res.text();
  if (expected) return assert.equal(res.status, expected, `${method} ${path}: ${text}`);
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : undefined;
}
const login = async (email, password) => ({ authorization: `Bearer ${(await call({}, 'POST', '/auth/login', { email, password })).token}` });
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.0011, `${msg}: esperado ${b}, veio ${a}`);

await call({ 'x-admin-key': KEY }, 'POST', '/platform/tenants', { name: slug, slug, adminName: 'Teste', adminEmail: `${slug}@example.com`, adminPassword: 'senha-smoke-123' });
const admin = await login(`${slug}@example.com`, 'senha-smoke-123');
const makeCondo = async (name, code) => {
  const condo = await call(admin, 'POST', '/admin/condominiums', { name });
  const meter = await call(admin, 'POST', '/admin/meters', { code, name: code });
  await call(admin, 'POST', `/admin/condominiums/${condo.id}/units`, { number: '101', meterIds: [meter.id] });
  return { condo, meter };
};
const a = await makeCondo('Cond Campo', 'C-101');
const b = await makeCondo('Outro', 'O-101');
await call(admin, 'POST', '/admin/users', { name: 'Leo', email: `leo-${slug}@example.com`, password: 'senha-smoke-123', role: 'reader', condominiumId: a.condo.id });
const reader = await login(`leo-${slug}@example.com`, 'senha-smoke-123');

const reading = (meter, value, daysAgo, extra = {}) => ({ id: randomUUID(), meterId: meter.id, value, readAt: at(daysAgo), photo, ...extra });
const send = (body, expected) => call(reader, 'POST', '/admin/field/readings', body, expected);
const review = (id, body, expected) => call(admin, 'POST', `/admin/field/readings/${id}/review`, body, expected);
const consumption = async () => (await call(admin, 'GET', `/admin/condominiums/${a.condo.id}/consumption?from=${at(29.9)}&to=${at(0)}`)).rows[0];
const packed = async () => (await call(reader, 'GET', `/admin/field/condominiums/${a.condo.id}/package`)).meters[0];

// Acesso do leiturista: só o próprio condomínio e só a leitura.
await call(reader, 'GET', '/admin/devices', undefined, 403);
await call(reader, 'GET', '/admin/field/readings', undefined, 403);
await call(reader, 'GET', `/admin/field/condominiums/${b.condo.id}/package`, undefined, 403);
await send(reading(b.meter, 1, 1), 403);

const first = reading(a.meter, 100, 30);
assert.equal((await send(first)).status, 'accepted');
assert.equal((await send(first)).id, first.id); // reenvio não duplica
assert.equal((await send(reading(a.meter, 112, 10))).status, 'accepted');
near((await consumption()).consumo, 12, 'consumo com leitura de campo');

// Duvidosas ficam fora do consumo até a conferência.
const low = await send(reading(a.meter, 90, 9));
assert.deepEqual([low.status, low.issues], ['review', ['lower']]);
const high = await send(reading(a.meter, 1130, 8));
assert.deepEqual([high.status, high.issues], ['review', ['too_high']]);
assert.deepEqual((await send(reading(a.meter, 112.5, 7.9, { photo: undefined }))).issues, ['no_photo']);
await send(reading(a.meter, 113, -1), 400);
near((await consumption()).consumo, 12, 'consumo não muda com leitura duvidosa');
assert.equal((await review(high.id, { action: 'accept', value: 113 })).originalValue, 1130);
near((await consumption()).consumo, 13, 'consumo com a leitura corrigida');
await review(high.id, { action: 'reject' });
near((await consumption()).consumo, 12, 'consumo depois de descartar');
await review(low.id, { action: 'reject' });

// Troca há 5 dias: antigo sai com 115, novo entra com 2 e outra escala.
await call(admin, 'POST', `/admin/meters/${a.meter.id}/replacements`, { replacedAt: at(5), code: 'C-101-N', multiplier: 0.1, oldFinalReading: 115, newInitialReading: 2 });
near((await packed()).previous.value, 2, 'anterior após a troca é a de instalação');
const afterSwap = await send(reading(a.meter, 4, 1));
assert.deepEqual([afterSwap.status, afterSwap.issues], ['accepted', []]); // 4 < 115, mas é outro aparelho
near((await consumption()).consumo, 17, 'consumo com troca'); // 100→115 + 2→4
const late = await send(reading(a.meter, 114, 6)); // celular ficou sem sinal: leitura de antes da troca
assert.deepEqual([late.status, late.previousValue], ['accepted', 112]);
near((await packed()).previous.value, 4, 'leitura atrasada não vira a anterior');
near((await consumption()).consumo, 17, 'consumo com leitura atrasada do aparelho antigo');
assert.equal((await send(reading(a.meter, 111, 5.5))).issues[0], 'lower');

// Registro de alterações: a conferência entra; o cadastro interno do medidor, não.
const log = (await call(admin, 'GET', '/admin/audit?limit=200')).items;
const fixed = log.find((x) => x.entity === 'field_reading' && x.changes.some((c) => c.field === 'value' && c.from === 1130 && c.to === 113));
assert.deepEqual([fixed?.entityName, fixed?.actorName, fixed?.condominiumId], ['C-101', 'Teste', a.condo.id]);
assert.ok(!log.some((x) => x.actorName === 'Leo'), 'cadastro interno em nome do leiturista');

console.log('leitura em campo: ok');

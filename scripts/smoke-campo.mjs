// Teste de fumaça da leitura em campo (usado no CI): cria uma empresa, envia leituras com foto,
// confere a trava, a fila de conferência, o consumo e a leitura atrasada de antes de uma troca.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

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

// Autoleitura: o link vale só para a própria unidade e só com o período aberto.
const pub = (method, token, body, expected) => call({}, method, `/public/autoleitura/${token}`, body, expected);
const s = await makeCondo('Cond Morador', 'M-101');
const self = `/admin/field/condominiums/${s.condo.id}/self-reading`;
await call(reader, 'GET', self, undefined, 403);
const tomorrow = at(-1).slice(0, 10);
await call(admin, 'POST', self, { closesOn: at(3).slice(0, 10) }, 400);
const opened = await call(admin, 'POST', self, { closesOn: tomorrow });
const { token } = opened.units[0];
const page = await pub('GET', token);
assert.deepEqual([page.open, page.unitLabel, page.meters.length], [true, '101', 1]);
assert.ok(!JSON.stringify(page).includes('responsibleName'), 'a página não mostra dados do morador');
const mine = (value) => ({ id: randomUUID(), meterId: s.meter.id, value, photo });
await pub('POST', token, { ...mine(50), meterId: a.meter.id }, 404); // medidor de outra unidade
await pub('POST', token, { ...mine(50), photo: undefined }, 400);
await pub('GET', 'link-que-nao-existe-aqui', undefined, 404);
const sentSelf = mine(50);
await pub('POST', token, sentSelf);
await pub('POST', token, sentSelf); // reenvio
const inbox = (await call(admin, 'GET', `/admin/field/readings?meterId=${s.meter.id}`)).items;
assert.deepEqual([inbox.length, inbox[0].source, inbox[0].status, inbox[0].issues], [1, 'resident', 'review', ['self_reading']]);
assert.equal((await call(admin, 'GET', self)).units[0].done, 1);
await call(admin, 'PATCH', '/admin/field/settings', { reviewSelf: false });
await pub('POST', token, mine(50.2));
assert.equal((await call(admin, 'GET', `/admin/field/readings?meterId=${s.meter.id}&status=accepted`)).total, 1);
await call(admin, 'PATCH', '/admin/field/settings', { reviewSelf: true });
for (const v of [50.3, 50.4, 50.5]) await pub('POST', token, mine(v));
await pub('POST', token, mine(50.6), 429);
const { token: fresh } = await call(admin, 'POST', `/admin/field/units/${opened.units[0].id}/self-reading-link`);
await pub('GET', token, undefined, 404); // link trocado
await call(admin, 'DELETE', self);
assert.equal((await pub('GET', fresh)).open, false);
await pub('POST', fresh, mine(51), 403);

// Leitura da foto por IA, com um serviço falso no lugar do Claude. A API precisa estar com
// ANTHROPIC_API_KEY (qualquer valor) e ANTHROPIC_BASE_URL=http://localhost:3999.
if (process.env.FIELD_AI_SMOKE) {
  const answers = [];
  const seen = [];
  const fake = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const ask = JSON.parse(body);
      seen.push(ask);
      const a = answers.shift();
      res.setHeader('content-type', 'application/json');
      if (a.status) return res.writeHead(a.status).end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'teste' } }));
      res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: ask.model, content: a.stop ? [] : [{ type: 'text', text: JSON.stringify({ reason: null, ...a }) }], stop_reason: a.stop ?? 'end_turn', stop_sequence: null, usage: { input_tokens: 2000, output_tokens: 100 } }));
    });
  }).listen(3999);
  const platform = { 'x-admin-key': KEY };
  const tenant = (await call(platform, 'GET', '/platform/tenants')).find((t) => t.slug === slug);
  await call(admin, 'PATCH', '/admin/field/settings', { aiReading: true });
  const c = await makeCondo('Cond IA', 'IA-101');
  const shoot = (value, daysAgo) => call(admin, 'POST', '/admin/field/readings', reading(c.meter, value, daysAgo));
  const find = async (id) => (await call(admin, 'GET', `/admin/field/readings?meterId=${c.meter.id}`)).items.find((f) => f.id === id);
  const settled = async (id) => {
    for (let i = 0; i < 80; i++) {
      const f = await find(id);
      if (f.aiStatus === 'done' || f.aiStatus === 'failed') return f;
      await new Promise((r) => setTimeout(r, 500));
    }
    assert.fail('a IA não processou a leitura');
  };
  assert.equal((await shoot(100, 20)).aiStatus, null); // sem cota liberada, nada vai para a IA
  await call(platform, 'PATCH', `/platform/tenants/${tenant.id}`, { limits: { aiPhotosPerMonth: 5 } });

  // Uma por vez: a resposta falsa segue a ordem dos pedidos.
  const cases = [
    [101, { digits: '00101,734', confidence: 'high' }, 'accepted', [], 'done'],
    [101.5, { digits: '00130,2', confidence: 'high' }, 'review', ['ai_mismatch'], 'done'],
    [101.8, { digits: null, confidence: 'low', reason: 'reflexo' }, 'review', ['ai_unreadable'], 'done'],
    [102, { stop: 'refusal' }, 'accepted', [], 'failed'],
  ];
  let day = 15;
  for (const [value, answer, status, issues, ai] of cases) {
    answers.push(answer);
    const sent = await shoot(value, day--);
    assert.deepEqual([sent.status, sent.aiStatus], ['accepted', 'pending']);
    const f = await settled(sent.id);
    assert.deepEqual([f.status, f.issues, f.aiStatus, f.applied], [status, issues, ai, status === 'accepted']);
  }
  // Morador: a IA que lê o mesmo número libera a leitura sem ninguém conferir.
  const ownUnit = (await call(admin, 'POST', `/admin/field/condominiums/${c.condo.id}/self-reading`, { closesOn: tomorrow })).units[0];
  answers.push({ digits: '00102,300', confidence: 'high' });
  const own = { id: randomUUID(), meterId: c.meter.id, value: 102.3, photo };
  await pub('POST', ownUnit.token, own);
  const checked = await settled(own.id);
  assert.deepEqual([checked.status, checked.issues, checked.applied], ['accepted', [], true]);

  assert.equal((await shoot(102.4, 0)).aiStatus, null); // cota do mês acabou
  assert.equal(seen.length, 5);
  assert.ok(!JSON.stringify(seen[1].messages).includes('101.5'), 'a IA não pode saber o valor digitado');
  assert.deepEqual((await call(admin, 'GET', '/admin/field/settings')).ai, { limit: 5, used: 5 });
  fake.close();
}

console.log('leitura em campo: ok');

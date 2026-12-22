#!/usr/bin/env node
// Teste de ponta a ponta da área do morador (usado no CI): convite, acesso só à própria unidade,
// mudança de morador, consumo, previsão, meta, foto da leitura e o síndico que também mora no prédio.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const API = process.env.API ?? 'http://localhost:3000/api';
const KEY = process.env.ADMIN_API_KEY;
assert(KEY, 'defina ADMIN_API_KEY');
const slug = `morador-${Date.now()}`;
const DAY = 86_400_000;
const now = Date.now();
const PASS = 'senha-smoke-123';
const mail = (n) => `${n}-${slug}@example.com`;
const photo = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]).toString('base64')}`;
/** Dia no fuso do sistema, n dias atrás. */
const day = (n) => new Date(now - n * DAY).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const midnight = (n) => Date.parse(`${day(n)}T00:00:00-03:00`);

async function raw(auth, method, path, body) {
  const res = await fetch(`${API}${path}`, { method, headers: { ...auth, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await res.text();
  let json = text;
  try {
    json = JSON.parse(text);
  } catch {
    /* foto ou vazio */
  }
  return { status: res.status, body: json };
}
async function call(auth, method, path, body, expected) {
  const r = await raw(auth, method, path, body);
  if (expected) assert.equal(r.status, expected, `${method} ${path}: ${JSON.stringify(r.body)}`);
  else assert(r.status < 300, `${method} ${path}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
const login = async (email, password = PASS) => ({ authorization: `Bearer ${(await call({}, 'POST', '/auth/login', { email, password })).token}` });
const near = (a, b, msg, tol = 0.02) => assert(a !== null && Math.abs(a - b) <= tol, `${msg}: esperado ${b}, veio ${a}`);
const tokenOf = (url) => url.split('#')[1];
const accept = async (url, o) => {
  const r = await call({}, 'POST', '/public/convite/accept', { token: tokenOf(url), password: PASS, ...o });
  return { auth: { authorization: `Bearer ${r.token}` }, user: r.user };
};

// ---- empresa com dois condomínios; leitura fecha há 10 dias, para o ciclo já ter andado
await call({ 'x-admin-key': KEY }, 'POST', '/platform/tenants', { name: slug, slug, adminName: 'Teste', adminEmail: mail('adm'), adminPassword: PASS });
const admin = await login(mail('adm'));
const billingDay = Math.min(28, Number(day(10).slice(8)));
const condo = await call(admin, 'POST', '/admin/condominiums', { name: 'Jardim Café', billingDay, settings: { waterTariff: 10 } });
await call(admin, 'PATCH', `/admin/condominiums/${condo.id}/branding`, { branding: { displayName: 'Meu Jardim', primaryColor: '#7a3e1d' } });
const other = await call(admin, 'POST', '/admin/condominiums', { name: 'Outro' });
const conn = await call(admin, 'POST', '/admin/connections', { providerCode: 'grouplink', name: 'GL' });
const cycleDays = Array.from({ length: 40 }, (_, n) => n).find((n) => Number(day(n).slice(8)) === billingDay);

// Dois medidores com 0,5 e 1 m³ por dia nos últimos 100 dias, de 6 em 6 horas.
const units = [];
for (const [i, perDay] of [0.5, 1].entries()) {
  const readings = [];
  for (let t = midnight(100); t <= now; t += DAY / 4) readings.push({ externalDeviceId: `R${i}`, time: new Date(t).toISOString(), metric: 'volume', value: 100 + ((t - midnight(100)) / DAY) * perDay });
  await call(admin, 'POST', `/admin/connections/${conn.id}/readings`, { readings });
  const device = (await call(admin, 'GET', '/admin/devices')).items.find((d) => d.externalId === `R${i}`);
  const meter = await call(admin, 'POST', '/admin/meters', { code: `${slug}-${i}`, name: `H${i}`, deviceId: device.id });
  units.push({ ...(await call(admin, 'POST', `/admin/condominiums/${condo.id}/units`, { block: 'A', number: `10${i + 1}`, responsibleName: `Ana ${i + 1}`, meterIds: [meter.id] })), meter, device });
}
const [u1, u2] = units;

// ---- convite
await call(admin, 'POST', `/admin/residents/units/${u1.id}/invite`, { since: day(-2) }, 400);
const inv = await call(admin, 'POST', `/admin/residents/units/${u1.id}/invite`, { name: 'Ana Souza', email: mail('ana'), since: day(95) });
assert(inv.url.includes(`/convite?empresa=${slug}#`));
await call(admin, 'POST', `/admin/residents/units/${u1.id}/invite`, { email: mail('ana') }, 409);
const info = await call({}, 'POST', '/public/convite/check', { token: tokenOf(inv.url) });
assert.deepEqual([info.brand.productName, info.condominiumName, info.unitLabel, info.email, info.hasAccount], ['Meu Jardim', 'Jardim Café', 'A · 101', mail('ana'), false]);
const renewed = await call(admin, 'POST', `/admin/residents/${inv.id}/link`, {});
await call({}, 'POST', '/public/convite/check', { token: tokenOf(inv.url) }, 404);
await call({}, 'POST', '/public/convite/accept', { token: tokenOf(renewed.url), password: 'curta' }, 400);
// O e-mail do convite vale, mesmo que a pessoa mande outro.
const ana = await accept(renewed.url, { email: mail('invasora') });
assert.deepEqual([ana.user.email, ana.user.accessScope, ana.user.unitIds, ana.user.resident], [mail('ana'), 'unit', [u1.id], true]);
await call({}, 'POST', '/public/convite/accept', { token: tokenOf(renewed.url), password: PASS }, 404);
const me = await call(ana.auth, 'GET', '/auth/me');
assert.equal(me.tenant.productName, 'Meu Jardim', 'marca do condomínio');

// ---- nada além da própria unidade
for (const path of ['/admin/condominiums', `/admin/condominiums/${condo.id}`, `/admin/condominiums/${condo.id}/consumption`, `/admin/units/${u1.id}`, `/admin/units/${u2.id}/consumption`, '/admin/devices', '/admin/users', '/admin/alerts', '/admin/field/readings', `/admin/residents/condominiums/${condo.id}`, '/admin/insights/overview', '/admin/reports/consumption', '/admin/audit', '/admin/tenant'])
  await call(ana.auth, 'GET', path, undefined, 403);
await call(ana.auth, 'POST', `/admin/residents/units/${u2.id}/invite`, {}, 403);
const users = await call(admin, 'GET', '/admin/users');
assert(!users.some((u) => u.email === mail('ana')), 'morador fora da lista de usuários do painel');

// ---- consumo, previsão, custo e meta
const [stay] = await call(ana.auth, 'GET', '/morador');
const water = async (auth, id) => (await call(auth, 'GET', `/morador/${id}/resumo`)).utilities[0];
const elapsed = (Math.floor(((now - midnight(100)) / DAY) * 4) / 4) - (100 - cycleDays);
let w = await water(ana.auth, stay.id);
near(w.consumption, elapsed * 0.5, 'consumo do ciclo');
near(w.dailyAverage, 0.5, 'média por dia');
const cycleLen = (Date.parse(w.cycle.to) - Date.parse(w.cycle.from)) / DAY;
near(w.forecast.volume, cycleLen * 0.5, 'previsão');
near(w.cost.forecast, cycleLen * 5, 'custo previsto', 0.1);
await call(ana.auth, 'PUT', `/morador/${stay.id}/meta`, { utility: 'gas', value: 3 }, 404);
await call(ana.auth, 'PUT', `/morador/${stay.id}/meta`, { utility: 'water', value: 0 }, 400);
await call(ana.auth, 'PUT', `/morador/${stay.id}/meta`, { utility: 'water', value: 10 });
w = await water(ana.auth, stay.id);
assert.deepEqual(w.goal, { value: 10, status: 'forecast' });
const cyc = (await call(ana.auth, 'GET', `/morador/${stay.id}/ciclo?ciclo=1`)).utilities[0];
near(cyc.days.reduce((n, d) => n + d.value, 0), cyc.consumption, 'soma dos dias', 0.51);
const hist = (await call(ana.auth, 'GET', `/morador/${stay.id}/historico`))[0].cycles;
assert(hist.length >= 3 && hist[0].partial, 'histórico começa na entrada do morador');

// ---- foto da leitura: só da própria unidade
const read = async (u, n) => call(admin, 'POST', '/admin/field/readings', { id: randomUUID(), meterId: u.meter.id, value: 100 + (100 - n) * (u === u1 ? 0.5 : 1), readAt: new Date(now - n * DAY).toISOString(), photo });
const [mine, theirs, recent] = [await read(u1, 20), await read(u2, 20), await read(u1, 1)];
let list = await call(ana.auth, 'GET', `/morador/${stay.id}/leituras`);
assert.deepEqual(list.map((x) => x.id), [recent.id, mine.id]);
await call(ana.auth, 'GET', `/morador/${stay.id}/leituras/${mine.id}/foto`);
await call(ana.auth, 'GET', `/morador/${stay.id}/leituras/${theirs.id}/foto`, undefined, 404);

// ---- mudança: Ana saiu há 5 dias e Bia entrou
await call(admin, 'POST', `/admin/residents/${stay.id}/end`, { lastDay: day(6) });
const goneMe = await call(ana.auth, 'GET', '/auth/me');
assert.deepEqual([goneMe.unitIds, goneMe.tenant.productName], [[], 'Meu Jardim']);
const [gone] = await call(ana.auth, 'GET', '/morador');
assert.equal(gone.current, false);
w = await water(ana.auth, stay.id);
near(w.consumption, Math.max(0, cycleDays - 5) * 0.5 || w.consumption, 'consumo só até a saída');
assert.equal(w.forecast, null);
const last = (await call(ana.auth, 'GET', `/morador/${stay.id}/ciclo`)).utilities[0].days.at(-1);
assert(Date.parse(last.time) < midnight(5), 'nenhum dia depois da mudança');
list = await call(ana.auth, 'GET', `/morador/${stay.id}/leituras`);
assert.deepEqual(list.map((x) => x.id), [mine.id], 'leitura posterior some');
await call(ana.auth, 'GET', `/morador/${stay.id}/leituras/${recent.id}/foto`, undefined, 404);
await call(ana.auth, 'PUT', `/morador/${stay.id}/meta`, { utility: 'water', value: 5 }, 404);

await call(admin, 'POST', `/admin/residents/units/${u1.id}/invite`, { email: mail('bia'), since: day(30) }, 400);
const bia = await accept((await call(admin, 'POST', `/admin/residents/units/${u1.id}/invite`, { since: day(5) })).url, { name: 'Bia Lima', email: mail('bia') });
const [biaStay] = await call(bia.auth, 'GET', '/morador');
near((await water(bia.auth, biaStay.id)).consumption, (elapsed - (cycleDays - 5)) * 0.5, 'consumo só depois da entrada');
assert.deepEqual((await call(bia.auth, 'GET', `/morador/${biaStay.id}/leituras`)).map((x) => x.id), [recent.id]);
for (const path of ['resumo', 'ciclo', 'historico', 'leituras']) await call(bia.auth, 'GET', `/morador/${stay.id}/${path}`, undefined, 404);
await call(admin, 'POST', `/admin/residents/${stay.id}/end`, { lastDay: day(0) }, 400);

// ---- contas: cada morador vê só as dos ciclos que fecharam com ele na unidade
const billing = `/admin/condominiums/${condo.id}/billing`;
await call(admin, 'PUT', `${billing}/config/water`, { settings: { modality: 'm3_medio', averageBase: 'conta', serviceFee: 3 } });
const closeCycle = async (reference, from, to) => {
  const c = await call(admin, 'POST', `${billing}/cycles`, { utility: 'water', reference, from: new Date(midnight(from)).toISOString(), to: new Date(midnight(to)).toISOString(), bill: { total: (from - to) * 15, volume: (from - to) * 1.5 } });
  const open = await call(ana.auth, 'GET', `/morador/${stay.id}/contas`);
  assert(!open.some((b) => b.reference === reference), 'fechamento em aberto não aparece');
  await call(admin, 'POST', `/admin/billing/cycles/${c.id}/close`, { expectedTotal: c.totals.charged });
  return c.lines;
};
const ref = (n) => `20${20 + n}-01`;
const first = await closeCycle(ref(1), 90, 60);
await closeCycle(ref(2), 60, 30);
const third = await closeCycle(ref(3), 30, 3);
const anaBills = await call(ana.auth, 'GET', `/morador/${stay.id}/contas`);
const biaBills = await call(bia.auth, 'GET', `/morador/${biaStay.id}/contas`);
assert.deepEqual([anaBills.map((b) => b.reference), biaBills.map((b) => b.reference)], [[ref(2), ref(1)], [ref(3)]]);
near(anaBills[1].total, 15 * 10 + 3, 'total da conta', 0.01);
const slip = (auth, s, b, status) => call(auth, 'GET', `/morador/${s}/contas/${b}/filipeta.pdf`, undefined, status);
assert(String(await slip(ana.auth, stay.id, anaBills[0].id)).startsWith('%PDF-'));
const own = (lines, unit) => lines.find((l) => l.unitId === unit.id).id;
await slip(ana.auth, stay.id, own(third, u1), 404);
await slip(bia.auth, biaStay.id, own(first, u1), 404);
await slip(ana.auth, stay.id, own(first, u2), 404);
const priced = await water(bia.auth, biaStay.id);
near(priced.cost.current, priced.consumption * 10, 'custo pelo último preço do m³', 0.01);
near(priced.cost.forecast, priced.forecast.volume * 10 + 3, 'previsão da conta com a taxa', 0.01);

// ---- síndico que também mora no prédio: a mesma conta, sem ver o painel de outros
await call(admin, 'POST', '/admin/users', { name: 'Caio', email: mail('caio'), password: PASS, role: 'operator', condominiumIds: [condo.id] });
const caioInvite = await call(admin, 'POST', `/admin/residents/units/${u2.id}/invite`, { email: mail('caio'), since: day(50) });
assert.equal((await call({}, 'POST', '/public/convite/check', { token: tokenOf(caioInvite.url) })).hasAccount, true);
await call({}, 'POST', '/public/convite/accept', { token: tokenOf(caioInvite.url), password: 'senha-errada-1' }, 401);
const caio = await accept(caioInvite.url, {});
assert.deepEqual([caio.user.accessScope, caio.user.resident], ['condominiums', true]);
assert.equal((await call(caio.auth, 'GET', '/morador')).length, 1);
await call(caio.auth, 'GET', `/admin/residents/condominiums/${condo.id}`);
await call(caio.auth, 'GET', `/admin/residents/condominiums/${other.id}`, undefined, 403);
const caioId = (await call(admin, 'GET', '/admin/users')).find((u) => u.email === mail('caio')).id;
await call(admin, 'DELETE', `/admin/users/${caioId}`);
const caio2 = await login(mail('caio'));
assert.equal((await call(caio2, 'GET', '/morador')).length, 1, 'deixou de ser síndico e continua morador');
await call(caio2, 'GET', `/admin/condominiums/${condo.id}`, undefined, 403);
// E o contrário: moradora eleita síndica ganha o painel na mesma conta.
await call(admin, 'POST', '/admin/users', { name: 'Bia Lima', email: mail('bia'), password: 'senha-nova-456', condominiumIds: [condo.id] });
const bia2 = await login(mail('bia'), 'senha-nova-456');
await call(bia2, 'GET', `/admin/condominiums/${condo.id}`);
assert.equal((await call(bia2, 'GET', '/morador')).length, 1);

// ---- convite em lote só para quem ainda não tem
const u3 = await call(admin, 'POST', `/admin/condominiums/${condo.id}/units`, { number: '103', responsibleName: 'Davi' });
const all = await call(admin, 'POST', `/admin/residents/condominiums/${condo.id}/invite-all`, {});
assert.deepEqual(all.invites.map((x) => x.unitId), [u3.id]);
const audit = JSON.stringify(await call(admin, 'GET', '/admin/audit?limit=200'));
assert(audit.includes('"entity":"resident"') && !audit.includes(tokenOf(all.invites[0].url)), 'convites no registro, sem o código');
// Outra empresa não alcança a moradia.
const foreign = await raw({ 'x-admin-key': KEY }, 'POST', `/admin/residents/${biaStay.id}/end`, { lastDay: day(0) });
assert.equal(foreign.status, 404, 'isolamento entre empresas');

console.log('área do morador: ok');

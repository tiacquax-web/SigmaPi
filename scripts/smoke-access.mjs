#!/usr/bin/env node
// Teste de ponta a ponta (usado no CI): administradora com vários condomínios, recuperação de
// senha por e-mail com a marca da empresa e registro de quem alterou o quê.
// A API precisa estar no ar com SMTP_URL=smtp://localhost:2525 (este script recebe os e-mails).
import assert from 'node:assert/strict';
import { createServer } from 'node:net';

const API = process.env.API ?? 'http://localhost:3000/api';
const KEY = process.env.ADMIN_API_KEY;
assert(KEY, 'defina ADMIN_API_KEY');
const id = `acesso-${Date.now()}`;

const mails = [];
const smtp = createServer((s) => {
  let data = null;
  let buf = '';
  s.on('error', () => {});
  s.write('220 teste\r\n');
  s.on('data', (d) => {
    buf += d.toString('latin1');
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (data !== null) {
        if (line === '.') {
          mails.push(data);
          data = null;
          s.write('250 ok\r\n');
        } else data += `${line}\n`;
      } else if (/^DATA/i.test(line)) {
        data = '';
        s.write('354 envie\r\n');
      } else if (/^QUIT/i.test(line)) s.end('221 tchau\r\n');
      else s.write('250 ok\r\n');
    }
  });
});
await new Promise((r) => smtp.listen(Number(process.env.SMTP_PORT ?? 2525), r));

async function call(method, path, { token, key, tenant, body, headers = {} } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(key && { 'x-admin-key': key }), ...(tenant && { 'x-tenant': tenant }), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = text;
  try {
    json = JSON.parse(text);
  } catch {
    /* CSV ou vazio */
  }
  return { status: res.status, body: json };
}
const ok = async (...a) => {
  const r = await call(...a);
  assert(r.status < 300, `${a[0]} ${a[1]}: HTTP ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const status = async (...a) => (await call(...a)).status;
/** Corpo do e-mail sem as quebras do quoted-printable. */
const plain = (raw) => Buffer.from(raw.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
async function mailTo(address, after) {
  for (let i = 0; i < 50; i++) {
    const m = mails.slice(after).find((x) => x.includes(address));
    if (m) return plain(m);
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`e-mail para ${address} não chegou`);
}

// ---- empresa, condomínios e a administradora
await ok('POST', '/platform/tenants', { key: KEY, body: { name: `Hidro ${id}`, slug: id, adminName: 'Ana Admin', adminEmail: `${id}@example.com`, adminPassword: 'senha-inicial-1', branding: { productName: 'Hidro Gestão', primaryColor: '#0f9d58' } } });
const admin = (await ok('POST', '/auth/login', { body: { email: `${id}@example.com`, password: 'senha-inicial-1' } })).token;
const [a, b, c] = await Promise.all(['Jardins', 'Paulista', 'Moema'].map((name) => ok('POST', '/admin/condominiums', { token: admin, body: { name } })));
const unitA = await ok('POST', `/admin/condominiums/${a.id}/units`, { token: admin, body: { block: 'A', number: '101' } });
const unitC = await ok('POST', `/admin/condominiums/${c.id}/units`, { token: admin, body: { number: '1' } });
const mgrMail = `lar-${id}@example.com`;
const mgr = await ok('POST', '/admin/users', { token: admin, body: { name: 'Lar Administradora', email: mgrMail, password: 'senha-da-lar-1', condominiumIds: [a.id, b.id] } });
assert.deepEqual(new Set(mgr.condominiumIds), new Set([a.id, b.id]));
assert.equal(await status('POST', '/admin/users', { token: admin, body: { name: 'Xis', email: `x${mgrMail}`, password: 'senha-xis-123', condominiumIds: [] } }), 400, 'lista vazia não pode virar acesso total');
assert.equal(await status('POST', '/admin/users', { token: admin, body: { name: 'Xis', email: `x${mgrMail}`, password: 'senha-xis-123', role: 'admin', condominiumIds: [a.id] } }), 400);
const foreign = await ok('POST', '/admin/condominiums', { key: KEY, body: { name: `Outro ${id}` } });
assert.equal(await status('POST', '/admin/users', { token: admin, body: { name: 'Xis', email: `x${mgrMail}`, password: 'senha-xis-123', condominiumIds: [foreign.id] } }), 400, 'condomínio de outra empresa');

const login = (password) => call('POST', '/auth/login', { body: { email: mgrMail, password } });
let lar = (await login('senha-da-lar-1')).body.token;
const names = async () => (await ok('GET', '/admin/condominiums', { token: lar })).map((x) => x.name);
assert.deepEqual(await names(), ['Jardins', 'Paulista']);
assert.equal(await status('GET', `/admin/condominiums/${b.id}/consumption`, { token: lar }), 200);
assert.equal(await status('GET', `/admin/condominiums/${b.id}/digest`, { token: lar }), 200);
assert.equal(await status('GET', `/admin/condominiums/${c.id}`, { token: lar }), 403);
assert.equal(await status('GET', `/admin/units/${unitA.id}`, { token: lar }), 200);
assert.equal(await status('GET', `/admin/units/${unitC.id}/consumption`, { token: lar }), 403);
for (const p of ['/admin/devices', '/admin/users', '/admin/audit', '/admin/tenant', '/admin/notifications']) assert.equal(await status('GET', p, { token: lar }), 403, p);
assert.equal(await status('PATCH', `/admin/condominiums/${a.id}`, { token: lar, body: { name: 'x' } }), 403);
const today = new Date().toISOString().slice(0, 10);
for (const kind of ['meter', 'reservoir']) {
  assert.equal(await status('GET', `/admin/reports/compare?kind=${kind}&periods=${today}`, { token: lar }), 200);
  assert.equal(await status('GET', `/admin/reports/compare?kind=${kind}&periods=${today}&condominiumId=${c.id}`, { token: lar }), 403);
}
assert.equal(await status('GET', '/admin/insights/analysis', { token: lar }), 200);
assert.equal(await status('GET', `/admin/insights/analysis?condominiumId=${c.id}`, { token: lar }), 403);

// Troca de condomínios vale na hora; excluir o condomínio tira o acesso, não o usuário.
await ok('PATCH', `/admin/users/${mgr.id}`, { token: admin, body: { condominiumIds: [b.id, c.id] } });
assert.deepEqual(await names(), ['Moema', 'Paulista']);
await ok('PATCH', `/admin/users/${mgr.id}`, { token: admin, body: { condominiumIds: [c.id] } });
await ok('DELETE', `/admin/condominiums/${c.id}`, { token: admin });
lar = (await login('senha-da-lar-1')).body.token;
assert.deepEqual(await names(), [], 'sem condomínio não vê nada');
await ok('PATCH', `/admin/users/${mgr.id}`, { token: admin, body: { condominiumIds: [a.id, b.id] } });

// Marca do painel: quem tem vários condomínios vê a da empresa; quem só tem um, a dele.
const brandName = async () => (await ok('GET', '/auth/me', { token: lar })).tenant.productName;
await ok('PATCH', `/admin/condominiums/${a.id}/branding`, { token: admin, body: { branding: { primaryColor: '#123456' } } });
assert.equal(await brandName(), 'Hidro Gestão');
assert.equal(await status('GET', `/admin/condominiums/${b.id}/branding`, { token: lar }), 200);

// ---- recuperação de senha
const before = mails.length;
const unknown = await ok('POST', '/auth/forgot', { body: { email: `ninguem-${id}@example.com` } });
const known = await ok('POST', '/auth/forgot', { body: { email: mgrMail.toUpperCase() }, headers: { 'x-forwarded-host': 'site-falso.com' } });
assert.deepEqual(unknown, known, 'a resposta não revela se o e-mail existe');
const mail = await mailTo(mgrMail, before);
assert(mail.includes('Hidro Gestão') && mail.includes('#0f9d58'), 'marca da empresa no e-mail');
assert(!mail.includes('%%') && !mail.includes('site-falso') && !/SigmaPi/i.test(mail.replace(/sigmapi\.local/g, '')), 'sem marcações nem marca da plataforma');
const token = mail.match(/redefinir-senha\?empresa=[\w-]+#([\w-]{43})/)?.[1];
assert(token, 'link no e-mail');
assert.deepEqual(await ok('POST', '/auth/reset/check', { body: { token } }), { valid: true });
await new Promise((r) => setTimeout(r, 1100));
const tries = await Promise.all([1, 2].map((n) => status('POST', '/auth/reset', { body: { token, password: `senha-nova-${n}00` } })));
assert.deepEqual(tries.sort(), [200, 400], 'link de uso único');
assert.equal(await status('GET', '/auth/me', { token: lar }), 401, 'sessão antiga encerrada');
assert.equal((await login('senha-da-lar-1')).status, 401);
await mailTo('foi alterada', before);
assert.equal(mails.slice(before).filter((m) => m.includes('ninguem-')).length, 0);
const link = await ok('POST', `/admin/users/${mgr.id}/reset-link`, { token: admin, body: {} });
await ok('POST', '/auth/reset', { body: { token: link.url.split('#')[1], password: 'senha-final-123' } });
const last = (await login('senha-final-123')).body.token;
const changed = await ok('POST', '/auth/password', { token: last, body: { currentPassword: 'senha-final-123', newPassword: 'senha-final-456' } });
assert.equal(await status('GET', '/auth/me', { token: changed.token }), 200, 'quem troca a própria senha continua dentro');

// ---- registro de alterações
await ok('PATCH', `/admin/condominiums/${a.id}`, { token: admin, body: { name: "Jardins d'Ávila", settings: { waterTariff: 12.5 } } });
await ok('POST', `/admin/condominiums/${a.id}/digest/send`, { token: admin });
const conn = await ok('POST', '/admin/connections', { token: admin, body: { name: 'GL', providerCode: 'grouplink', settings: { webhookAuth: 'none' }, credentials: { secretAccessKey: 'SEGREDO-NAO-PODE-APARECER' } } });
await ok('PATCH', `/admin/users/${mgr.id}`, { key: KEY, tenant: id, body: { name: 'Lar Adm.' } });
const meter = await ok('POST', '/admin/meters', { token: admin, body: { code: 'HID-1', name: 'HID-1', utility: 'water' } });
await ok('PATCH', `/admin/units/${unitA.id}`, { token: admin, body: { meterIds: [meter.id] } });
await ok('POST', `/admin/connections/${conn.id}/readings`, { token: admin, body: { readings: [{ externalDeviceId: 'RADIO-2', time: new Date().toISOString(), metric: 'volume', value: 1 }] } });
const radio = (await ok('GET', '/admin/devices', { token: admin })).items[0];
await ok('POST', `/admin/meters/${meter.id}/replacements`, { token: admin, body: { deviceId: radio.id, replacedAt: new Date(Date.now() - 1000).toISOString(), code: 'HID-2', newInitialReading: 0 } });
const log = await ok('GET', '/admin/audit?limit=200', { token: admin });
const find = (f) => log.items.find(f) ?? assert.fail(`não registrado: ${f}`);
const rename = find((x) => x.entity === 'condominium' && x.action === 'update');
assert.equal(rename.actorName, 'Ana Admin');
assert.deepEqual(rename.changes, [{ field: 'name', from: 'Jardins', to: "Jardins d'Ávila" }, { field: 'settings.waterTariff', from: null, to: 12.5 }]);
find((x) => x.label === 'Enviou o resumo do dia' && x.condominiumId === a.id && x.entityName === "Jardins d'Ávila");
find((x) => x.entity === 'unit' && x.action === 'create' && x.entityName === 'A · 101');
find((x) => x.entity === 'condominium' && x.action === 'delete' && x.entityName === 'Moema');
find((x) => x.entity === 'connection' && x.entityId === conn.id && x.changes.some((y) => y.secret && y.field === 'credentials'));
find((x) => x.entity === 'user' && x.actorName === 'Lar Administradora' && x.changes.some((y) => y.field === 'password_hash' && y.secret));
find((x) => x.entity === 'user' && x.changes.some((y) => y.field === 'condominium_ids' && y.from === 'Jardins, Paulista' && y.to === 'Moema, Paulista'));
find((x) => x.entity === 'meter_replacement' && x.entityName === 'HID-2' && x.condominiumId === a.id);
find((x) => x.label === 'Importou leituras: 1 leituras' && x.entityName === 'GL');
const support = find((x) => x.actorSupport && x.entityName === 'Lar Adm.');
assert.deepEqual([support.actorName, support.actorEmail, support.ip], ['Suporte', null, null], 'a equipe da plataforma aparece só como Suporte');
const dump = JSON.stringify(log) + JSON.stringify(await ok('GET', '/admin/audit?format=csv', { token: admin }));
for (const secret of ['SEGREDO-NAO', 'scrypt$', token]) assert(!dump.includes(secret), `segredo no registro: ${secret}`);
const page1 = await ok('GET', '/admin/audit?limit=2', { token: admin });
const page2 = await ok('GET', `/admin/audit?limit=2&before=${page1.next}`, { token: admin });
assert.deepEqual([...page1.items, ...page2.items].map((x) => x.id), log.items.slice(0, 4).map((x) => x.id));
const onlyA = await ok('GET', `/admin/audit?condominiumId=${a.id}&search=${encodeURIComponent("d'Áv")}`, { token: admin });
assert(onlyA.items.length && onlyA.items.every((x) => x.condominiumId === a.id));
const platform = await ok('GET', '/admin/audit?limit=200', { key: KEY });
assert(!JSON.stringify(platform).includes('Ana Admin'), 'registro isolado por empresa');
await ok('DELETE', `/admin/condominiums/${foreign.id}`, { key: KEY });

console.log(`acessos, senha e registro de alterações: ok (${log.items.length} registros, ${mails.length} e-mails)`);
process.exit(0);

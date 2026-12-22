// Chamado por smoke-email.sh. Confere de que endereço e por qual servidor sai o e-mail de cada empresa.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import tls from 'node:tls';

const { API, ADMIN_API_KEY: KEY, CERT_DIR } = process.env;
const run = Date.now();

// ---- serviço de envio simulado (API de domínios)
const domains = new Map();
createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d)).on('end', () => {
    const send = (s, j) => res.writeHead(s, { 'content-type': 'application/json' }).end(JSON.stringify(j));
    const key = req.headers.authorization?.slice(7);
    if (key === 're_somente_envio_123') return send(401, { name: 'restricted_api_key', message: 'only send' });
    if (key !== 're_chave_completa_123') return send(400, { name: 'validation_error', message: 'API key is invalid' });
    const [, , id, action] = req.url.split('/');
    if (req.method === 'POST' && !id) {
      const d = { id: `d${domains.size}`, name: JSON.parse(body).name, status: 'not_started', records: [{ record: 'DKIM', type: 'TXT', name: 'resend._domainkey', value: 'p=x', status: 'not_started' }, { record: 'Tracking', type: 'CNAME', name: 'links', value: 'y', status: 'not_started' }] };
      domains.set(d.id, d);
      return send(201, d);
    }
    if (!id) return send(200, { data: [...domains.values()] });
    const d = domains.get(id);
    if (!d) return send(404, { name: 'not_found', message: 'not found' });
    if (action === 'verify') d.status = d.asked ? 'verified' : ((d.asked = true), 'pending');
    if (req.method === 'DELETE') domains.delete(id);
    send(200, d);
  });
}).listen(3056);

// ---- servidor SMTP simulado (TLS), para o serviço de envio e para o servidor próprio
const inbox = [];
let busyOnce = false;
let broken = false;
const PASS = { resend: 're_chave_completa_123', 'usuario@propria': 'senha-propria-123' };
tls.createServer({ key: readFileSync(`${CERT_DIR}/key.pem`), cert: readFileSync(`${CERT_DIR}/cert.pem`) }, (sock) => {
  let user, data = null, buf = '', mail = {};
  const say = (l) => sock.write(`${l}\r\n`);
  sock.on('error', () => {});
  say('220 teste');
  sock.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (data !== null) {
        if (line === '.') { inbox.push({ ...mail, user, data }); data = null; say('250 ok'); } else data += `${line}\n`;
      } else if (/^EHLO/i.test(line)) say('250-teste\r\n250 AUTH PLAIN');
      else if (/^AUTH PLAIN /i.test(line)) {
        const [, u, p] = Buffer.from(line.slice(11), 'base64').toString().split('\0');
        if (!broken && PASS[u] === p) { user = u; say('235 ok'); } else say('535 credenciais invalidas');
      } else if (/^MAIL/i.test(line)) {
        if (busyOnce) { busyOnce = false; say('451 aguarde'); } else { mail = { from: line.match(/<(.*?)>/)[1], to: [] }; say('250 ok'); }
      } else if (/^RCPT/i.test(line)) { mail.to.push(line.match(/<(.*?)>/)[1]); say('250 ok'); }
      else if (/^DATA/i.test(line)) { data = ''; say('354 manda'); }
      else if (/^QUIT/i.test(line)) { say('221 tchau'); sock.end(); }
      else say('250 ok');
    }
  });
}).listen(2465);

// ---- API
const client = (headers) => async (method, path, body, expected) => {
  const res = await fetch(`${API}${path}`, { method, headers: { ...headers, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await res.text();
  if (expected) { assert.equal(res.status, expected, `${method} ${path}: ${text}`); return text; }
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : undefined;
};
const platform = client({ 'x-admin-key': KEY });
const company = async (x) => {
  const slug = `mail-${x}-${run}`;
  await platform('POST', '/platform/tenants', { name: `Empresa ${x}`, slug, adminName: 'Teste', adminEmail: `${slug}@example.com`, adminPassword: 'senha-smoke-123', branding: { supportEmail: `suporte@${x}.com.br` } });
  const { token } = await client({})('POST', '/auth/login', { email: `${slug}@example.com`, password: 'senha-smoke-123' });
  return Object.assign(client({ authorization: `Bearer ${token}` }), { email: `${slug}@example.com` });
};
const testMail = async (who) => {
  const r = await who('POST', '/admin/notifications/test-email', { to: 'alguem@destino.com' });
  assert.equal(r.status, 'sent', r.detail);
  return inbox.at(-1);
};
const confirmDomain = async (who, from) => {
  await who('PUT', '/admin/mail/domain', { from });
  await who('PUT', '/admin/mail', { mode: 'domain' }, 400); // ainda não confirmado
  assert.equal((await who('POST', '/admin/mail/domain/check')).domain.verified, false);
  assert.equal((await who('POST', '/admin/mail/domain/check')).domain.verified, true);
  assert.equal((await who('PUT', '/admin/mail', { mode: 'domain' })).mode, 'domain');
};

const [a, b] = [await company('a'), await company('b')];

// Nada configurado: registra como não enviado.
assert.equal((await a('POST', '/admin/notifications/test-email', { to: 'x@y.com' })).status, 'skipped');

// E-mail do SigmaPi pelo serviço de envio.
assert.match(await platform('PUT', '/admin/mail/provider', { apiKey: 're_somente_envio_123' }, 400), /Full access/);
await platform('PUT', '/admin/mail/provider', { apiKey: 're_errada_1234567' }, 400);
await a('PUT', '/admin/mail/provider', { apiKey: 're_chave_completa_123' }, 403);
await platform('PUT', '/admin/mail/provider', { apiKey: 're_chave_completa_123' });
await confirmDomain(platform, 'avisos@plataforma.test');

// Empresa que não escolheu: endereço do SigmaPi, nome e resposta dela.
busyOnce = true; // o servidor pede para esperar e o envio é refeito
let m = await testMail(a);
assert.equal(m.from, 'avisos@plataforma.test');
assert.match(m.data, /^From: "?Empresa a"? <avisos@plataforma\.test>$/m);
assert.match(m.data, /^Reply-To: suporte@a\.com\.br$/m);

// Servidor próprio: só entra em uso depois de conectar; a senha nunca volta.
const smtp = { host: 'smtp.propria.test', port: 2465, user: 'usuario@propria', password: 'errada', from: 'avisos@propria.test' };
assert.match(await a('PUT', '/admin/mail', { mode: 'smtp', smtp }, 400), /senha/i);
assert.match(await a('PUT', '/admin/mail', { mode: 'smtp', smtp: { ...smtp, host: 'smtp.interna.test' } }, 400), /endereço público/);
await a('PUT', '/admin/mail', { mode: 'smtp', smtp: { ...smtp, port: 5432 } }, 400);
assert.equal((await a('GET', '/admin/mail')).mode, 'platform');
await a('PUT', '/admin/mail', { mode: 'smtp', smtp: { ...smtp, password: 'senha-propria-123' } });
assert.ok(!JSON.stringify(await a('GET', '/admin/mail')).includes('senha-propria-123'));
m = await testMail(a);
assert.deepEqual([m.user, m.from], ['usuario@propria', 'avisos@propria.test']);
// Sem senha: vale a salva, mas só para o mesmo servidor.
await a('PUT', '/admin/mail', { mode: 'smtp', smtp: { ...smtp, password: undefined, from: 'outro@propria.test' } });
assert.match(await a('PUT', '/admin/mail', { mode: 'smtp', smtp: { ...smtp, password: undefined, host: 'smtp.servico.test' } }, 400), /Informe a senha/);
assert.equal((await testMail(a)).from, 'outro@propria.test');

// Domínio próprio, sem senha. Ninguém pega o domínio de outro.
await b('PUT', '/admin/mail/domain', { from: 'x@gmail.com' }, 400);
await b('PUT', '/admin/mail/domain', { from: 'x@plataforma.test' }, 409);
await b('PUT', '/admin/mail/domain', { from: 'x@sub.plataforma.test' }, 409);
await confirmDomain(b, `avisos@b${run}.test`);
await a('PUT', '/admin/mail/domain', { from: `x@b${run}.test` }, 409);
m = await testMail(b);
assert.deepEqual([m.user, m.from], ['resend', `avisos@b${run}.test`]);

// Uma não vê a configuração da outra.
assert.equal((await b('GET', '/admin/mail')).smtp, null);
assert.equal((await a('GET', '/admin/mail')).domain, null);

// Falha aparece na tela e some quando volta a funcionar.
broken = true;
assert.equal((await a('POST', '/admin/notifications/test-email', { to: 'x@y.com' })).status, 'failed');
assert.match((await a('GET', '/admin/mail')).lastError, /recusados/);
broken = false;
await testMail(a);
assert.equal((await a('GET', '/admin/mail')).lastError, null);

const waitMail = async (match) => {
  for (let i = 0; i < 50; i++) {
    const hit = inbox.find(match);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail('e-mail não chegou');
};
// Pedido de orçamento do site é da plataforma.
await client({})('POST', '/public/orcamentos', { name: 'Teste', email: 'z@exemplo.com', profile: 'condominio' });
assert.equal((await waitMail((x) => x.to.includes('equipe@exemplo.com'))).from, 'avisos@plataforma.test');

// Recuperação de senha: sai pelo e-mail que a empresa do usuário escolheu.
await client({})('POST', '/auth/forgot', { email: a.email });
assert.equal((await waitMail((x) => x.to.includes(a.email))).from, 'outro@propria.test');
await client({})('POST', '/auth/forgot', { email: b.email });
assert.equal((await waitMail((x) => x.to.includes(b.email))).from, `avisos@b${run}.test`);
// A troca fica no registro de alterações, sem a senha.
const log = JSON.stringify(await a('GET', '/admin/audit?entity=mail_settings'));
assert.match(log, /smtp_password/);
assert.ok(!log.includes('v1.') && !log.includes('senha-propria'));

// Voltar para o e-mail do SigmaPi.
await a('PUT', '/admin/mail', { mode: 'platform' });
assert.equal((await testMail(a)).from, 'avisos@plataforma.test');

// Desfaz o que foi feito na empresa da plataforma.
await platform('PUT', '/admin/mail', { mode: 'platform' });
await platform('DELETE', '/admin/mail/domain');
console.log(`e-mail por empresa: ${inbox.length} mensagens conferidas`);
process.exit(0);

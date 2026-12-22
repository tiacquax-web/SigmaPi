// Sigilo (usado no CI): nada que um cliente ou visitante recebe pode citar outros sistemas, empresas
// ou pessoas ligadas a quem opera a plataforma. Confere o site, o painel compilado, a documentação
// da API e as respostas vistas por uma empresa cliente. Precisa da API no ar e de web/dist.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.BASE ?? 'http://localhost:3000';
const KEY = process.env.ADMIN_API_KEY;
assert.ok(KEY, 'defina ADMIN_API_KEY');
const FORBIDDEN = /acqua|giulia|east side|m[ée]ier|porto mare|\bhrm\b/gi;

const problems = [];
function check(where, text) {
  for (const m of text.matchAll(FORBIDDEN)) problems.push(`${where}: "${text.slice(Math.max(0, m.index - 40), m.index + 40).replace(/\s+/g, ' ')}"`);
}

// Arquivos entregues ao navegador (em latin1 para olhar também os metadados das imagens).
for (const dir of ['web/dist', 'site']) {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  assert.ok(files.length, `${dir} vazio`);
  for (const f of files) {
    const path = join(f.parentPath, f.name);
    assert.ok(!path.endsWith('.map'), `mapa de código publicado: ${path}`);
    check(path, readFileSync(path, /\.(jpe?g|png|webp|ico|woff2?)$/.test(path) ? 'latin1' : 'utf8'));
  }
}

const call = async (path, { method = 'GET', body, headers = {} } = {}) => {
  const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, text: await res.text() };
};
const ok = async (path, opts) => {
  const r = await call(path, opts);
  assert.ok(r.status < 300, `${path}: HTTP ${r.status} ${r.text.slice(0, 200)}`);
  return r.text;
};

for (const path of ['/', '/docs', '/docs-json', '/api/public/branding', '/api/health']) check(path, await ok(path));

// Uma empresa cliente não vê, não cria e não alcança as integrações da plataforma.
const slug = `sigilo-${Date.now()}`;
const platform = { 'x-admin-key': KEY };
await ok('/api/platform/tenants', { method: 'POST', headers: platform, body: { name: slug, slug, adminName: 'Teste', adminEmail: `${slug}@example.com`, adminPassword: 'senha-sigilo-123' } });
const { token } = JSON.parse(await ok('/api/auth/login', { method: 'POST', body: { email: `${slug}@example.com`, password: 'senha-sigilo-123' } }));
const client = { authorization: `Bearer ${token}` };
const inside = { ...platform, 'x-tenant': slug };

const hidden = JSON.parse(await ok('/api/admin/providers', { headers: platform })).filter((p) => p.panel);
assert.ok(hidden.length, 'a plataforma deixou de ver a integração de saída');
for (const p of hidden) {
  const body = { providerCode: p.code, name: 'Envio', enabled: false };
  assert.equal((await call('/api/admin/connections', { method: 'POST', headers: client, body })).status, 400);
  // Mesmo que a plataforma crie uma dentro da empresa, os usuários da empresa não a enxergam.
  const { id } = JSON.parse(await ok('/api/admin/connections', { method: 'POST', headers: inside, body }));
  await ok(`/api/admin/connections/${id}`, { headers: inside });
  for (const [method, path] of [['GET', ''], ['PATCH', ''], ['DELETE', ''], ['POST', '/test'], ['POST', '/sync'], ['POST', '/outbound/meters'], ['POST', '/health'], ['GET', '/batch/files']]) {
    const r = await call(`/api/admin/connections/${id}${path}`, { method, headers: client, body: method === 'PATCH' ? { name: 'Outro' } : undefined });
    assert.equal(r.status, 404, `${method} ${path}: HTTP ${r.status}`);
  }
  await ok(`/api/admin/connections/${id}`, { headers: inside });
}
for (const path of ['/api/admin/providers', '/api/admin/connections', '/api/admin/tenant', '/api/auth/me', '/api/admin/audit?limit=200', '/api/admin/audit?format=csv', '/api/admin/audit/actors']) check(`cliente ${path}`, await ok(path, { headers: client }));
assert.equal(JSON.parse(await ok('/api/admin/connections', { headers: client })).length, 0);
// O registro de alterações também não: nem a criação da integração, nem o que foi feito nela.
const connectionsIn = async (headers) => JSON.parse(await ok('/api/admin/audit?entity=connection', { headers })).items.length;
assert.deepEqual([await connectionsIn(client), (await connectionsIn(inside)) > 0], [0, true]);

// Quem é da plataforma aparece como "Suporte" dentro da empresa cliente.
assert.equal(JSON.parse(await ok('/api/auth/me', { headers: inside })).name, 'Suporte');

if (problems.length) {
  console.error(`Ligação visível encontrada:\n- ${[...new Set(problems)].join('\n- ')}`);
  process.exit(1);
}
console.log('sigilo: site, painel, documentação e respostas da API sem ligações visíveis');

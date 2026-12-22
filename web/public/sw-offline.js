/*
 * Abrir o painel sem internet (tela do leiturista). Guarda só a casca do app: a página e os
 * arquivos de /assets. Dados e fotos ficam no IndexedDB (src/lib/fieldStore.ts), nunca aqui.
 */
const SHELL = 'sigmapi-shell-v1';

/** Guarda a página e tudo o que ela carrega; só troca a versão antiga se a nova veio inteira. */
async function saveShell(response) {
  const html = await response.clone().text();
  if (!html.includes('<div id="root">')) return;
  const assets = [...new Set(html.match(/\/assets\/[^"'\s)]+/g) || [])];
  const cache = await caches.open(SHELL);
  await Promise.all(
    assets.map(async (url) => {
      if (!(await cache.match(url))) await cache.add(url);
    }),
  );
  await cache.put('/', response);
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname;
    if (path !== '/' && !assets.includes(path)) await cache.delete(req);
  }
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(fetch('/', { cache: 'no-cache' }).then(saveShell));
});

self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    if (/^\/(api|docs|socket\.io|realtime)(\/|$)/.test(url.pathname)) return;
    e.respondWith(
      (async () => {
        try {
          // Sinal fraco: depois de 4 s abre a versão guardada em vez de esperar.
          const res = await fetch(req, { signal: AbortSignal.timeout(4000) });
          if (res.ok) e.waitUntil(saveShell(res.clone()).catch(() => {}));
          if (res.status < 500) return res;
        } catch {
          /* sem internet */
        }
        return (await caches.match('/', { cacheName: SHELL })) || Response.error();
      })(),
    );
    return;
  }
  // Os nomes em /assets mudam a cada versão: o que está guardado nunca fica velho.
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(req, { cacheName: SHELL, ignoreVary: true }).then((hit) => hit || fetch(req)));
  }
});

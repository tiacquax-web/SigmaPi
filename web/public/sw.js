/*
 * Service worker único do painel (só pode haver um por endereço). Registrado em src/lib/sw.ts.
 * - Aqui: avisos de alerta com o painel fechado (push) e o toque no aviso.
 * - Uso sem internet (install, activate, fetch): fica em sw-offline.js, carregado por importScripts.
 * O texto, o ícone e o endereço do aviso vêm prontos do servidor (src/modules/mobile/push-rules.ts).
 */
importScripts('/sw-offline.js');

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data.text() };
  }
  // Sempre mostra algo: o navegador cancela a permissão de quem recebe um push e não avisa.
  event.waitUntil(
    self.registration.showNotification(data.title || 'Novo alerta', {
      body: data.body || 'Abra o painel para ver os detalhes.',
      icon: data.icon,
      badge: data.badge,
      tag: data.tag,
      lang: 'pt-BR',
      data: { url: data.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((w) => w.focused) || windows[0];
      if (!open) return self.clients.openWindow(url.href);
      // O painel aberto troca de tela sozinho (Layout.tsx), sem recarregar.
      open.postMessage({ type: 'open-url', path: url.pathname + url.search });
      return open.focus();
    })(),
  );
});

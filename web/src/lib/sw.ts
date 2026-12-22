import { DEMO } from './api';

/** Service worker único do painel (public/sw.js): uso sem internet e avisos. */
export function registerServiceWorker() {
  if (DEMO || import.meta.env.DEV || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch((e) => console.warn('Service worker não registrado', e));
  });
}

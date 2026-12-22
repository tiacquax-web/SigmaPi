import { DEMO } from './api';

/** Registra o service worker (public/sw.js): avisos com o painel fechado e uso sem internet. */
export function registerServiceWorker() {
  if (DEMO || import.meta.env.DEV || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {
    /* sem service worker o painel funciona igual, só não avisa fechado */
  });
}

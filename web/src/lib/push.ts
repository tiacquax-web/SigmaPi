import { useSyncExternalStore } from 'react';
import { api, DEMO, session } from './api';

export type PushSeverity = 'info' | 'warning' | 'critical';
export type PushTopic = 'all' | 'reservoirs' | 'meters';

export interface PushDevice {
  id: string;
  deviceLabel: string;
  minSeverity: PushSeverity;
  topics: PushTopic;
  lastSentAt: string | null;
  createdAt: string;
}

export interface PushPrefs {
  minSeverity?: PushSeverity;
  topics?: PushTopic;
}

// ---------------------------------------------------------------- aparelho
/** iPhone e iPad (o iPad se apresenta como Mac com tela de toque). */
export function isIos(ua = navigator.userAgent, touch = navigator.maxTouchPoints) {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
}

/** Aberto pelo ícone instalado, e não pelo navegador. */
export function isInstalled() {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

export function deviceLabel(ua = navigator.userAgent, touch = navigator.maxTouchPoints): string {
  const system = isIos(ua, touch)
    ? /iPhone/.test(ua) ? 'iPhone' : 'iPad'
    : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows'
    : /Macintosh/.test(ua) ? 'Mac'
    : /Linux|CrOS/.test(ua) ? 'Linux'
    : 'Aparelho';
  const browser = /Edg/.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /OPR\//.test(ua) ? 'Opera' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  return browser ? `${system} · ${browser}` : system;
}

export type PushSupport = 'ok' | 'install-first' | 'unsupported';

/** No iPhone os avisos só existem no aplicativo instalado na tela de início. */
export function pushSupport(): PushSupport {
  if (DEMO) return 'unsupported';
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'ok';
  return isIos() && !isInstalled() ? 'install-first' : 'unsupported';
}

// ---------------------------------------------------------------- instalação
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let installPrompt: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const setPrompt = (p: InstallPrompt | null) => {
  installPrompt = p;
  listeners.forEach((l) => l());
};
if (typeof window !== 'undefined') {
  // O navegador avisa cedo que o painel pode ser instalado; guarda para o botão "Instalar".
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    setPrompt(e as InstallPrompt);
  });
  window.addEventListener('appinstalled', () => setPrompt(null));
}

/** Função que abre a instalação do navegador, ou null se ele não ofereceu. */
export function useInstallPrompt() {
  const p = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => installPrompt,
  );
  if (!p) return null;
  return async () => {
    await p.prompt();
    await p.userChoice;
    setPrompt(null);
  };
}

// ---------------------------------------------------------------- avisos
/** Usuário que ligou os avisos neste navegador: outro que entrar aqui não herda os avisos dele. */
const OWNER_KEY = 'sigmapi.pushUser';

export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const raw = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function sameKey(a: ArrayBuffer | null, b: Uint8Array) {
  if (!a) return true;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

async function browserSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'ok') return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return (await reg?.pushManager.getSubscription()) ?? null;
}

async function register(prefs?: PushPrefs): Promise<PushDevice> {
  const key = keyBytes((await api.get<{ publicKey: string }>('/push/key')).publicKey);
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = sub.toJSON();
  return api.post<PushDevice>('/push/subscribe', { endpoint, keys: { p256dh: keys?.p256dh, auth: keys?.auth }, deviceLabel: deviceLabel(), ...prefs });
}

/** Pede a permissão (precisa vir de um toque do usuário) e liga os avisos neste aparelho. */
export async function enablePush(userId: string, prefs?: PushPrefs): Promise<PushDevice> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(permission === 'denied' ? 'O navegador está bloqueando os avisos. Libere as notificações deste endereço nas configurações.' : 'Os avisos precisam da sua permissão.');
  }
  // Aparelho que era de outro usuário: começa com um endereço novo.
  if (localStorage.getItem(OWNER_KEY) !== userId) await (await browserSubscription())?.unsubscribe();
  const device = await register(prefs);
  localStorage.setItem(OWNER_KEY, userId);
  return device;
}

export async function updatePush(prefs: PushPrefs): Promise<PushDevice> {
  return register(prefs);
}

/** Desliga neste aparelho, no servidor e no navegador. */
export async function disablePush() {
  const sub = await browserSubscription();
  localStorage.removeItem(OWNER_KEY);
  if (!sub) return;
  try {
    if (session.token) await api.post('/push/unsubscribe', { endpoint: sub.endpoint });
  } finally {
    await sub.unsubscribe();
  }
}

/** Situação deste aparelho para o usuário logado (null = avisos desligados). */
export async function currentPush(userId: string): Promise<PushDevice | null> {
  if (localStorage.getItem(OWNER_KEY) !== userId) return null;
  const sub = await browserSubscription();
  return sub ? api.post<PushDevice | null>('/push/device', { endpoint: sub.endpoint }) : null;
}

export async function testPush() {
  const sub = await browserSubscription();
  if (!sub) throw new Error('Os avisos não estão ligados neste aparelho');
  await api.post('/push/test', { endpoint: sub.endpoint });
}

/**
 * Ao abrir o painel: confirma o endereço deste aparelho no servidor (o navegador pode tê-lo trocado)
 * ou, se quem entrou é outra pessoa, desliga os avisos de quem usava antes.
 */
export async function syncPush(userId: string) {
  if (pushSupport() !== 'ok') return;
  const owner = localStorage.getItem(OWNER_KEY);
  if (!owner) return;
  if (owner !== userId) {
    await (await browserSubscription())?.unsubscribe();
    localStorage.removeItem(OWNER_KEY);
  } else if (Notification.permission === 'granted') {
    const sub = await browserSubscription();
    // Desligado em outro aparelho pela lista de "Minha conta": respeita e desliga aqui também.
    if (sub && !(await currentPush(userId))) {
      await sub.unsubscribe();
      localStorage.removeItem(OWNER_KEY);
    } else await register();
  }
}

/** Alerta com o painel aberto em segundo plano, para quem não ligou os avisos com ele fechado. */
export async function showLocalAlert(title: string, body: string, tag: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || localStorage.getItem(OWNER_KEY)) return;
  const reg = await navigator.serviceWorker?.getRegistration('/');
  await reg?.showNotification(title, { body, tag, data: { url: '/alertas' } });
}

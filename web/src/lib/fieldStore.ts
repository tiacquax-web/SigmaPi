/**
 * Leituras em campo sem internet: o pacote do condomínio e as leituras a enviar ficam no
 * IndexedDB do celular. A leitura só sai daqui depois que o servidor confirma.
 */
import { api, ApiError, DEMO, session } from './api';
import type { FieldCondo, FieldPackage, NewFieldReading, FieldStatus } from './types';

export interface OutboxItem {
  id: string;
  owner: string;
  condominiumId: string;
  unitLabel: string;
  body: NewFieldReading;
  /** Recusada pelo servidor (não adianta reenviar igual). */
  error?: string;
}

type Store = 'packages' | 'lists' | 'outbox';
const KEY: Record<Store, string> = { packages: 'key', lists: 'owner', outbox: 'id' };

let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('sigmapi-campo', 1);
    r.onupgradeneeded = () => (Object.keys(KEY) as Store[]).forEach((s) => r.result.createObjectStore(s, { keyPath: KEY[s] }));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => {
      opening = null;
      reject(new Error('Este navegador não deixa guardar leituras no celular. Saia do modo anônimo.'));
    };
  });
  return opening;
}

async function run<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    // Só confirma depois que a transação terminou de gravar.
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(new Error('Não foi possível guardar no celular. Verifique o espaço livre.'));
  });
}

const listeners = new Set<() => void>();
export function onFieldChange(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const changed = () => listeners.forEach((fn) => fn());

/** Falha de rede ou servidor fora do ar: vale tentar de novo depois. */
export const isTransient = (e: unknown) => !(e instanceof ApiError) || e.status >= 500 || e.status === 429;

// ---------------------------------------------------------------- pacote
export async function loadCondos(owner: string): Promise<{ list: FieldCondo[]; offline: boolean }> {
  try {
    const list = await api.get<FieldCondo[]>('/admin/field/condominiums');
    await run('lists', 'readwrite', (s) => s.put({ owner, list }));
    return { list, offline: false };
  } catch (e) {
    if (!isTransient(e)) throw e;
    const saved = await run<{ list: FieldCondo[] } | undefined>('lists', 'readonly', (s) => s.get(owner));
    if (!saved) throw new Error('Sem internet e nada guardado neste celular. Conecte uma vez para baixar os condomínios.');
    return { list: saved.list, offline: true };
  }
}

export async function downloadPackage(owner: string, condoId: string): Promise<FieldPackage> {
  const pkg = await api.get<FieldPackage>(`/admin/field/condominiums/${condoId}/package`);
  await run('packages', 'readwrite', (s) => s.put({ key: `${owner}|${condoId}`, pkg }));
  changed();
  return pkg;
}

export async function savedPackage(owner: string, condoId: string): Promise<FieldPackage | null> {
  const row = await run<{ pkg: FieldPackage } | undefined>('packages', 'readonly', (s) => s.get(`${owner}|${condoId}`));
  return row?.pkg ?? null;
}

/** Condomínios já baixados neste celular. */
export async function savedPackageIds(owner: string): Promise<Set<string>> {
  const keys = await run('packages', 'readonly', (s) => s.getAllKeys());
  return new Set(keys.map(String).filter((k) => k.startsWith(`${owner}|`)).map((k) => k.slice(owner.length + 1)));
}

// ---------------------------------------------------------------- envio
export async function pendingItems(owner: string): Promise<OutboxItem[]> {
  const all = await run<OutboxItem[]>('outbox', 'readonly', (s) => s.getAll());
  return all.filter((i) => i.owner === owner).sort((a, b) => a.body.readAt.localeCompare(b.body.readAt));
}

export async function queueReading(item: OutboxItem) {
  await run('outbox', 'readwrite', (s) => s.put(item));
  changed();
}

export async function discardReading(id: string) {
  await run('outbox', 'readwrite', (s) => s.delete(id));
  changed();
}

let flushing: Promise<number> | null = null;
/** Envia o que está guardado, na ordem em que foi lido. Devolve quantas ainda faltam. */
export function flush(owner: string): Promise<number> {
  flushing ??= send(owner).finally(() => (flushing = null));
  return flushing;
}

async function send(owner: string): Promise<number> {
  // Lê a fila de novo a cada envio: a próxima leitura pode ser gravada durante o envio desta.
  for (;;) {
    const item = (await pendingItems(owner)).find((i) => !i.error);
    if (!item) break;
    if (!session.token && !DEMO) break;
    try {
      await api.post<{ status: FieldStatus }>('/admin/field/readings', item.body);
      await run('outbox', 'readwrite', (s) => s.delete(item.id));
    } catch (e) {
      // 401: a sessão venceu; a leitura espera o próximo login.
      if (isTransient(e) || (e as ApiError).status === 401) break;
      await run('outbox', 'readwrite', (s) => s.put({ ...item, error: (e as Error).message }));
    }
    changed();
  }
  return (await pendingItems(owner)).length;
}

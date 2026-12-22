import { demoRequest } from './demo';

/** Modo demonstração: dados simulados, sem backend (build --mode demo ou ?demo na URL). */
export const DEMO =
  import.meta.env.MODE === 'demo' ||
  (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('demo'));

const TOKEN_KEY = 'sigmapi.token';

export const session = {
  get token() {
    return localStorage.getItem(TOKEN_KEY);
  },
  set(token: string | null) {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  },
};

const ACTING_KEY = 'sigmapi.actingTenant';

/** Equipe da plataforma: empresa cliente que está sendo acessada (cabeçalho x-tenant). */
export const actingTenant = {
  get(): string | null {
    try {
      return localStorage.getItem(ACTING_KEY);
    } catch {
      return null;
    }
  },
  set(slug: string | null) {
    if (slug) localStorage.setItem(ACTING_KEY, slug);
    else localStorage.removeItem(ACTING_KEY);
  },
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

export function qs(q?: Query): string {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export async function request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
  const url = `/api${path}${qs(query)}`;
  if (DEMO) return demoRequest<T>(method, `${path}${qs(query)}`, body);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (session.token) headers.Authorization = `Bearer ${session.token}`;
  const acting = actingTenant.get();
  if (acting && session.token) headers['x-tenant'] = acting;
  const res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (res.status === 401 && !path.startsWith('/auth/login')) onUnauthorized();
  if (!res.ok) {
    let msg = `Erro ${res.status}`;
    try {
      const j = await res.json();
      msg = Array.isArray(j.message) ? j.message.join('; ') : (j.message ?? msg);
    } catch {
      /* sem corpo */
    }
    throw new ApiError(res.status, msg);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const api = {
  get: <T>(path: string, query?: Query) => request<T>('GET', path, undefined, query),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
};

export type FileFormat = 'csv' | 'xlsx' | 'pdf';

/** Baixa um relatório (CSV, ou Excel e PDF com a marca) e salva no computador. */
export async function downloadFile(path: string, query: Query, format: FileFormat, filename: string) {
  let blob: Blob;
  if (DEMO) {
    if (format !== 'csv') throw new Error('Na demonstração só o CSV pode ser baixado. No sistema, o arquivo sai com a sua marca.');
    blob = new Blob([await demoRequest<string>('GET', `${path}${qs({ ...query, format })}`)], { type: 'text/csv;charset=utf-8' });
  } else {
    const headers: Record<string, string> = {};
    if (session.token) headers.Authorization = `Bearer ${session.token}`;
    const acting = actingTenant.get();
    if (acting && session.token) headers['x-tenant'] = acting;
    const res = await fetch(`/api${path}${qs({ ...query, format })}`, { headers });
    if (res.status === 401) onUnauthorized();
    if (!res.ok) throw new ApiError(res.status, 'Não foi possível gerar o arquivo');
    blob = await res.blob();
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${filename}.${format}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Baixa (ou abre em outra aba) um arquivo gerado pela API: PDF, Excel, TXT. O nome vem do servidor. */
export async function fetchDocument(path: string, opts: { body?: unknown; open?: boolean } = {}) {
  if (DEMO) throw new Error('Na demonstração os arquivos não são gerados. No sistema, este botão baixa o arquivo pronto.');
  // A aba precisa abrir no clique; depois da resposta o navegador bloquearia.
  const tab = opts.open ? window.open('', '_blank') : null;
  try {
    const headers: Record<string, string> = {};
    if (session.token) headers.Authorization = `Bearer ${session.token}`;
    const acting = actingTenant.get();
    if (acting && session.token) headers['x-tenant'] = acting;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`/api${path}`, { method: opts.body !== undefined ? 'POST' : 'GET', headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
    if (res.status === 401) onUnauthorized();
    if (!res.ok) {
      const j = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
      throw new ApiError(res.status, [j?.message ?? 'Não foi possível gerar o arquivo'].flat().join('; '));
    }
    const url = URL.createObjectURL(await res.blob());
    if (tab) tab.location.href = url;
    else {
      const a = document.createElement('a');
      a.href = url;
      a.download = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ?? 'arquivo';
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    tab?.close();
    throw e;
  }
}

/** Imagem protegida por login (foto da leitura), como blob. */
export async function fetchImage(path: string): Promise<Blob> {
  if (DEMO) return (await fetch(await demoRequest<string>('GET', path))).blob();
  const headers: Record<string, string> = session.token ? { Authorization: `Bearer ${session.token}` } : {};
  const acting = actingTenant.get();
  if (acting && session.token) headers['x-tenant'] = acting;
  const res = await fetch(`/api${path}`, { headers });
  if (!res.ok) throw new ApiError(res.status, 'Não foi possível abrir a foto');
  return res.blob();
}

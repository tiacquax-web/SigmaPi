import type { AxiosInstance, AxiosResponse } from 'axios';
import { createHash } from 'node:crypto';
import { parse } from 'csv-parse/sync';
import { safeHttpClient } from '../../../../common/utils/safe-http.js';
import { APP_TIMEZONE } from '../../../../common/utils/timezone.js';
import { getPath } from '../payload-mapper.js';
import { ProviderRateLimitError } from '../tim/spc-client.js';
import type { GenericAuth, GenericRequest } from './generic-settings.js';

export type Vars = Record<string, string | number | Date | undefined>;

const MAX_PAGES = 50;
const TOKEN_TTL_MS = 50 * 60_000;

export class RequestLimitReached extends Error {}

function formatDate(d: Date, format: string, tz: string): string {
  if (format === 'epoch') return String(Math.floor(d.getTime() / 1000));
  if (format === 'epoch_ms') return String(d.getTime());
  if (format === 'iso') return d.toISOString();
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  const br = `${p.day}/${p.month}/${p.year}`;
  const ymd = `${p.year}-${p.month}-${p.day}`;
  const hms = `${p.hour}:${p.minute}:${p.second}`;
  switch (format) {
    case 'data':
      return ymd;
    case 'data_br':
      return br;
    case 'data_hora':
      return `${ymd} ${hms}`;
    case 'data_hora_br':
      return `${br} ${hms}`;
    default:
      throw new Error(`Formato de data desconhecido: ${format}`);
  }
}

/** Troca {{campo}} e {{campo|formato}} pelos valores da consulta. */
export function fillTemplate(template: string, vars: Vars, tz: string, encode: (s: string) => string): string {
  return template.replace(/\{\{\s*([a-z_]+)\s*(?:\|\s*([a-z_]+)\s*)?\}\}/gi, (_, name: string, format?: string) => {
    const v = vars[name.toLowerCase()];
    if (v === undefined) throw new Error(`Campo desconhecido ou vazio na consulta: {{${name}}}`);
    return encode(v instanceof Date ? formatDate(v, format ?? 'iso', tz) : String(v));
  });
}

const jsonEscape = (s: string) => JSON.stringify(s).slice(1, -1);

/** Respostas em JSON ou CSV. */
export function parseBody(body: string): unknown {
  const text = body.replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  try {
    return JSON.parse(text);
  } catch {
    /* não é JSON */
  }
  if (text.startsWith('<')) throw new Error('A resposta veio em XML ou HTML. O conector aceita JSON e CSV');
  const header = text.split(/\r?\n/, 1)[0];
  const delimiter = [';', '\t', ','].sort((a, b) => header.split(b).length - header.split(a).length)[0];
  if (!header.includes(delimiter)) throw new Error(`A resposta não é JSON nem CSV: ${text.slice(0, 80)}`);
  return parse(text, { columns: true, delimiter, skip_empty_lines: true, trim: true, relax_column_count: true, relax_quotes: true });
}

function retryAt(res: AxiosResponse): Date {
  const secs = Number(res.headers['retry-after']);
  return new Date(Date.now() + (Number.isFinite(secs) && secs > 0 ? Math.min(secs, 6 * 3600) : 15 * 60) * 1000);
}

interface CachedToken {
  token: string;
  expiresAt: number;
}
const tokens = new Map<string, CachedToken>();

export interface ClientOptions {
  connectionId: string;
  baseUrl: string;
  auth: GenericAuth;
  credentials: Record<string, string>;
  timezone?: string;
  maxRequests: number;
  /** Espera entre chamadas, para não sobrecarregar o provedor. */
  delayMs?: number;
}

/** Cliente das APIs configuradas pelo painel: autenticação, campos na consulta e paginação. */
export class GenericClient {
  requests = 0;
  private readonly http: AxiosInstance;
  private readonly tz: string;

  constructor(private readonly o: ClientOptions) {
    this.tz = o.timezone || APP_TIMEZONE;
    this.http = safeHttpClient({ responseType: 'text', transformResponse: (d) => d, validateStatus: () => true, headers: { Accept: 'application/json, text/csv;q=0.8, */*;q=0.5' } });
  }

  private url(path: string): string {
    return /^https?:\/\//i.test(path) ? path : `${this.o.baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
  }

  private cacheKey(): string {
    return createHash('sha256').update(JSON.stringify([this.o.connectionId, this.o.baseUrl, this.o.auth, this.o.credentials])).digest('hex');
  }

  private async token(force = false): Promise<string> {
    const { auth, credentials: c } = this.o;
    const key = this.cacheKey();
    const cached = tokens.get(key);
    if (!force && cached && cached.expiresAt > Date.now()) return cached.token;
    const url = this.url(auth.tokenUrl!);
    let res: AxiosResponse;
    if (auth.type === 'oauth2') {
      const form = new URLSearchParams({ grant_type: 'client_credentials', client_id: c.clientId ?? '', client_secret: c.clientSecret ?? '', ...(auth.scope ? { scope: auth.scope } : {}) });
      res = await this.send({ method: 'POST', url, data: form.toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    } else {
      const vars = { usuario: c.username ?? '', senha: c.password ?? '', chave: c.token ?? '' };
      const data = fillTemplate(auth.loginBody || '{"username":"{{usuario}}","password":"{{senha}}"}', vars, this.tz, jsonEscape);
      res = await this.send({ method: 'POST', url, data, headers: { 'Content-Type': 'application/json' } });
    }
    if (res.status >= 400) throw new Error(`Login recusado pela API (HTTP ${res.status}). Confira usuário e senha`);
    const parsed = parseBody(String(res.data));
    const guess = auth.tokenPath ? [auth.tokenPath] : ['access_token', 'token', 'accessToken', 'data.token', 'data.access_token', 'jwt'];
    const token = typeof parsed === 'string' ? parsed : guess.map((p) => getPath(parsed, p)).find((t) => typeof t === 'string' && t);
    if (typeof token !== 'string' || !token) throw new Error('O login respondeu, mas o token não foi encontrado. Informe o campo do token');
    const ttl = Number(getPath(parsed, 'expires_in'));
    if (tokens.size > 500) tokens.clear();
    tokens.set(key, { token, expiresAt: Date.now() + (ttl > 60 ? Math.min((ttl - 30) * 1000, TOKEN_TTL_MS) : TOKEN_TTL_MS) });
    return token;
  }

  private async authorize(url: string, forceToken: boolean): Promise<{ url: string; headers: Record<string, string> }> {
    const { auth, credentials: c } = this.o;
    const need = (v: string | undefined, what: string) => {
      if (!v) throw new Error(`Falta preencher ${what} da API`);
      return v;
    };
    switch (auth.type) {
      case 'bearer':
        return { url, headers: { Authorization: `Bearer ${need(c.token, 'o token')}` } };
      case 'header':
        return { url, headers: { [auth.name!]: `${auth.scheme ? `${auth.scheme} ` : ''}${need(c.token, 'a chave')}` } };
      case 'query': {
        const u = new URL(url);
        u.searchParams.set(auth.name!, need(c.token, 'a chave'));
        return { url: u.toString(), headers: {} };
      }
      case 'basic':
        return { url, headers: { Authorization: `Basic ${Buffer.from(`${need(c.username, 'o usuário')}:${c.password ?? ''}`).toString('base64')}` } };
      case 'login':
      case 'oauth2':
        return { url, headers: { [auth.name ?? 'Authorization']: `${auth.scheme ?? 'Bearer'} ${await this.token(forceToken)}`.trim() } };
      default:
        return { url, headers: {} };
    }
  }

  private async send(req: { method: string; url: string; data?: string; headers?: Record<string, string> }): Promise<AxiosResponse> {
    if (this.requests >= this.o.maxRequests) throw new RequestLimitReached();
    if (this.requests && this.o.delayMs) await new Promise((r) => setTimeout(r, this.o.delayMs));
    this.requests++;
    try {
      return await this.http.request(req);
    } catch (err) {
      // A mensagem do axios pode trazer a URL com a chave: fica só a causa.
      const e = err as { code?: string; message?: string; cause?: Error };
      if (e.code === 'ECONNABORTED' || e.code === 'ETIMEDOUT') throw new Error('A API não respondeu a tempo');
      if (e.code === 'ENOTFOUND') throw new Error(`Servidor não encontrado: ${new URL(req.url).hostname}`);
      if (e.code === 'ECONNREFUSED') throw new Error('A API recusou a conexão');
      throw new Error(`Falha ao chamar a API: ${(e.cause?.message ?? e.message ?? 'erro desconhecido').replace(/https?:\/\/\S+/g, '')}`);
    }
  }

  async call(req: GenericRequest, vars: Vars, absoluteUrl?: string): Promise<unknown> {
    const target = absoluteUrl ?? this.url(fillTemplate(req.path, vars, this.tz, encodeURIComponent));
    const data = req.method === 'POST' ? fillTemplate(req.body ?? '{}', vars, this.tz, jsonEscape) : undefined;
    const label = new URL(target).pathname;
    for (let attempt = 0; ; attempt++) {
      const a = await this.authorize(target, attempt > 0);
      const res = await this.send({ method: req.method, url: a.url, data, headers: { ...a.headers, ...(data ? { 'Content-Type': 'application/json' } : {}) } });
      const renewable = this.o.auth.type === 'login' || this.o.auth.type === 'oauth2';
      if (res.status === 401 && renewable && attempt === 0) continue;
      if (res.status === 429 || res.status === 503) {
        const at = retryAt(res);
        throw new ProviderRateLimitError(`A API pediu para esperar (HTTP ${res.status})`, at);
      }
      if (res.status === 401 || res.status === 403) throw new Error(`A API recusou a credencial (HTTP ${res.status}) em ${label}`);
      if (res.status >= 300 && res.status < 400) throw new Error(`A API redirecionou ${label}. Informe o endereço final`);
      if (res.status >= 400) throw new Error(`A API respondeu HTTP ${res.status} em ${label}: ${String(res.data ?? '').replace(/\s+/g, ' ').slice(0, 200)}`);
      return parseBody(String(res.data ?? ''));
    }
  }

  /** Percorre as páginas: {{pagina}}, {{deslocamento}} ou o campo `nextPath` da resposta. */
  async *pages(req: GenericRequest, vars: Vars, countRecords: (payload: unknown) => number): AsyncGenerator<unknown> {
    const tpl = req.path + (req.body ?? '');
    const byPage = /\{\{\s*pagina/i.test(tpl);
    const byOffset = /\{\{\s*deslocamento/i.test(tpl);
    const byCursor = /\{\{\s*cursor/i.test(tpl);
    let offset = 0;
    let cursor = '';
    let absolute: string | undefined;
    let previous = '';
    for (let page = 1; page <= MAX_PAGES; page++) {
      const payload = await this.call(req, { ...vars, pagina: page, deslocamento: offset, cursor }, absolute);
      const n = countRecords(payload);
      const signature = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      // API que ignora o número da página devolveria a mesma resposta para sempre.
      if (signature === previous) return;
      previous = signature;
      yield payload;
      if (req.nextPath) {
        const next = getPath(payload, req.nextPath);
        if (next === undefined || next === null || next === '' || next === false) return;
        if (byCursor) cursor = String(next);
        else if (!byPage && !byOffset) {
          const current = new URL(absolute ?? this.url(fillTemplate(req.path, { ...vars, pagina: page, deslocamento: offset, cursor }, this.tz, encodeURIComponent)));
          const url = new URL(String(next), current);
          if (url.origin !== new URL(this.o.baseUrl).origin) throw new Error('A próxima página aponta para outro servidor');
          absolute = url.toString();
        }
      } else if (!byPage && !byOffset) return;
      if (!n) return;
      offset += n;
    }
  }
}

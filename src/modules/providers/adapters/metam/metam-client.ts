import axios, { AxiosError, AxiosInstance } from 'axios';
import { ProviderRateLimitError, RequestBudgetExceeded } from '../tim/spc-client.js';
import { APP_TIMEZONE } from '../../../../common/utils/timezone.js';
import { MetamSettings } from './metam-settings.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface TokenPair {
  access: string;
  refresh: string | null;
  /** Instante (ms) em que o access token expira. */
  expiresAt: number;
  /** Fuso da revenda, lido uma vez por login. */
  timezone?: string;
}

/** Rotas de escrita liberadas: {x} = um identificador (número ou IMEI). */
export const WRITE_ROUTES: [string, string][] = [
  ['PUT', '/equipment/{x}/relay'],
  ['PUT', '/alert/{x}'],
  ['PATCH', '/alert/received-status/{x}'],
  ['POST', '/alert/{x}/comment'],
  ['PATCH', '/location/received-alerts/{x}'],
  ['PUT', '/equipment/{x}/analogic-input/{x}'],
  ['POST', '/equipment-outputs/{x}'],
  ['PATCH', '/equipment-outputs/{x}'],
  ['POST', '/client/{x}/contact'],
  ['PUT', '/client/{x}/contact/{x}'],
  ['DELETE', '/client/{x}/contact/{x}'],
  ['POST', '/supervisory/generate-link/{x}'],
  ['DELETE', '/supervisory/generate-link/{x}'],
];

/** Consultas extras usadas pelas telas de configuração. */
export const READ_ROUTES = [
  '/last-report/{x}',
  '/equipment/{x}',
  '/equipment/{x}/analogic-input',
  '/equipment-outputs/{x}',
  '/alert',
  '/alert/{x}',
  '/location/{x}/received-alerts',
  '/user',
  '/client/{x}/contacts',
  '/supervisory/generate-link/{x}',
  '/permission-profile/my-permissions',
];

export function routeMatches(template: string, path: string): boolean {
  const esc = template.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{x\\\}/g, '[A-Za-z0-9_-]+');
  return new RegExp(`^${esc}$`).test(path);
}

export function isAllowedWrite(method: string, path: string): boolean {
  return WRITE_ROUTES.some(([m, t]) => m === method && routeMatches(t, path));
}

/** Tokens por usuário (URL + e-mail), para não fazer login a cada coleta. */
const tokenCache = new Map<string, TokenPair>();

/** Esquece todos os tokens (usado nos testes). */
export function resetMetamTokenCache(): void {
  tokenCache.clear();
}

/** Lê o `exp` do JWT sem validar a assinatura (só para saber quando renovar). */
export function jwtExpiry(token: string): number | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const payload = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return typeof payload?.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function retryAfter(err: AxiosError): Date {
  const h = err.response?.headers ?? {};
  const raw = h['retry-after'] ?? h['ratelimit-reset'];
  const secs = Number(Array.isArray(raw) ? raw[0] : raw);
  return new Date(Date.now() + (Number.isFinite(secs) && secs > 0 ? Math.min(secs, 3600) : 60) * 1000);
}

/**
 * Cliente da API da Metam. SOMENTE CONSULTA: além do login, só faz GET nas rotas de leitura
 * configuradas. Chamadas uma de cada vez, com espera mínima entre elas e teto por coleta,
 * porque o servidor da Metam limita o número de requisições.
 */
export class MetamClient {
  private readonly http: AxiosInstance;
  private readonly cacheKey: string;
  private calls = 0;
  private lastCallAt = 0;

  constructor(
    private readonly s: MetamSettings,
    private readonly credentials: Record<string, string>,
  ) {
    const baseURL = (credentials.baseUrl || s.baseUrl || '').replace(/\/+$/, '');
    if (!baseURL) throw new Error('Metam: URL base da API não configurada');
    if (!credentials.username || !credentials.password) {
      throw new Error('Metam: cadastre o e-mail e a senha do usuário da plataforma Metam na conexão');
    }
    this.http = axios.create({
      baseURL,
      headers: { Accept: 'application/json', 'User-Agent': 'SigmaPi/1.0' },
      timeout: s.limits.timeoutMs,
      maxRedirects: 0,
    });
    this.cacheKey = `${baseURL}|${credentials.username.toLowerCase()}`;
  }

  get requestsMade(): number {
    return this.calls;
  }

  private async throttle(): Promise<void> {
    if (this.calls >= this.s.limits.maxRequestsPerRun) throw new RequestBudgetExceeded();
    const wait = this.lastCallAt + this.s.limits.minRequestIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.calls++;
    this.lastCallAt = Date.now();
  }

  private store(access: string, refresh: string | null): TokenPair {
    const pair = { access, refresh, expiresAt: jwtExpiry(access) ?? Date.now() + 30 * 60_000 };
    tokenCache.set(this.cacheKey, pair);
    return pair;
  }

  private async login(): Promise<TokenPair> {
    await this.throttle();
    try {
      const { data } = await this.http.post(this.s.endpoints.login, {
        email: this.credentials.username,
        password: this.credentials.password,
        is_web: false,
      });
      if (!data?.access_token) throw new Error('Metam: login sem access_token na resposta');
      return this.store(data.access_token, data.refresh_token ?? null);
    } catch (err) {
      throw this.translate(err, this.s.endpoints.login, true);
    }
  }

  private async refresh(pair: TokenPair): Promise<TokenPair | null> {
    if (!pair.refresh) return null;
    await this.throttle();
    try {
      const { data } = await this.http.post(this.s.endpoints.refresh, { refresh_token: pair.refresh });
      return data?.access_token ? this.store(data.access_token, data.refresh_token ?? pair.refresh) : null;
    } catch (err) {
      if (err instanceof RequestBudgetExceeded) throw err;
      return null;
    }
  }

  /** Token válido: do cache, renovado pelo refresh token ou por um login novo. */
  async token(force = false): Promise<string> {
    const cached = tokenCache.get(this.cacheKey);
    if (!force && cached && cached.expiresAt - 60_000 > Date.now()) return cached.access;
    const renewed = cached ? await this.refresh(cached) : null;
    return (renewed ?? (await this.login())).access;
  }

  /** Esquece o token deste usuário (ex.: senha trocada). */
  forget(): void {
    tokenCache.delete(this.cacheKey);
  }

  /** Rotas de consulta liberadas: as configuradas, com {id}/{imei} trocados por um identificador. */
  private readonly allowed = (path: string) => {
    const e = this.s.endpoints;
    const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const templates = [
      e.locations,
      e.alerts,
      e.timezone,
      e.locationDetail,
      e.supervisories,
      e.supervisoryDetail,
      e.equipment,
      e.analogInputs,
      e.alertRules,
      e.locationAlerts,
      e.events,
    ].filter((t): t is string => !!t);
    return templates.some((t) => new RegExp(`^${esc(t).replace(/\\\{(id|imei)\\\}/g, '[A-Za-z0-9_-]+')}$`).test(path));
  };

  /**
   * Escrita na Metam (só a pedido de um administrador no painel). Só as rotas de WRITE_ROUTES;
   * qualquer outra é recusada aqui, antes de sair do SigmaPi.
   */
  async send<T = unknown>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
    if (!isAllowedWrite(method, path)) throw new Error(`Metam: escrita fora da lista permitida (${method} ${path})`);
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.token(attempt > 0);
      await this.throttle();
      try {
        const res = await this.http.request<T>({ method, url: path, data: body, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
        return res.data;
      } catch (err) {
        if (attempt === 0 && axios.isAxiosError(err) && err.response?.status === 401) {
          this.forget();
          continue;
        }
        throw this.translate(err, path);
      }
    }
    throw new Error('Metam: não foi possível autenticar');
  }

  /** GET em qualquer rota de leitura da lista READ_ROUTES (usado pelas telas de configuração). */
  async read<T = unknown>(path: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!READ_ROUTES.some((r) => routeMatches(r, path))) throw new Error(`Metam: consulta fora da lista permitida (${path})`);
    return this.get<T>(path, params, true);
  }

  /** GET numa rota de consulta, com o token. Um 401 faz um novo login e repete uma vez. */
  async get<T = unknown>(path: string, params: Record<string, unknown> = {}, checked = false): Promise<T> {
    if (!checked && !this.allowed(path)) throw new Error(`Metam: rota fora da lista de consultas (${path})`);
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.token(attempt > 0);
      await this.throttle();
      try {
        const res = await this.http.get<T>(path, {
          params,
          headers: { Authorization: `Bearer ${token}` },
          paramsSerializer: { indexes: null },
        });
        return res.data;
      } catch (err) {
        if (attempt === 0 && axios.isAxiosError(err) && err.response?.status === 401) {
          this.forget();
          continue;
        }
        throw this.translate(err, path);
      }
    }
    throw new Error('Metam: não foi possível autenticar');
  }

  /**
   * Fuso das datas: o da conexão, senão o da revenda na Metam (consultado uma vez por login e
   * guardado com o token), senão o do SigmaPi.
   */
  async timezone(): Promise<string> {
    if (this.s.timezone) return this.s.timezone;
    const cached = tokenCache.get(this.cacheKey);
    if (cached?.timezone) return cached.timezone;
    let tz = APP_TIMEZONE;
    if (this.s.endpoints.timezone) {
      try {
        const body = await this.get<{ timezone?: unknown }>(this.s.endpoints.timezone);
        const v = typeof body?.timezone === 'string' ? body.timezone.trim() : '';
        if (v && isValidTimezone(v)) tz = v;
      } catch (err) {
        if (err instanceof RequestBudgetExceeded || err instanceof ProviderRateLimitError) throw err;
      }
    }
    const entry = tokenCache.get(this.cacheKey);
    if (entry) entry.timezone = tz;
    return tz;
  }

  /** Saúde do serviço (rota pública). */
  async health(): Promise<{ httpStatus: number; body: unknown }> {
    await this.throttle();
    try {
      const res = await this.http.get(this.s.endpoints.health, { validateStatus: () => true });
      return { httpStatus: res.status, body: res.data };
    } catch (err) {
      throw this.translate(err, this.s.endpoints.health);
    }
  }

  private translate(err: unknown, path: string, isLogin = false): Error {
    if (err instanceof RequestBudgetExceeded || err instanceof ProviderRateLimitError) return err;
    if (axios.isAxiosError(err)) {
      const status = err.response?.status;
      const body = err.response?.data as Record<string, unknown> | undefined;
      const msg = typeof body?.message === 'string' ? body.message : typeof body?.detail === 'string' ? body.detail : '';
      if (status === 429) return new ProviderRateLimitError('Metam pediu para aguardar (HTTP 429)', retryAfter(err));
      if (isLogin && status && status < 500) {
        return new Error(`Metam recusou o login${msg ? ` (${msg})` : ''}: confira o e-mail e a senha do usuário da plataforma Metam`);
      }
      if (status === 401 || status === 403) return new Error(`Metam recusou o acesso (HTTP ${status}) em ${path}: o usuário não tem permissão para esta consulta`);
      if (status === 404) return new Error(`Metam: rota não encontrada (${path}). Confira a URL base`);
      if (status === 422) {
        const detail = Array.isArray(body?.detail) ? (body!.detail as { loc?: unknown[]; msg?: string }[]).map((d) => `${(d.loc ?? []).slice(1).join('.')}: ${d.msg}`).join('; ') : '';
        return new Error(`Metam recusou os dados em ${path} (HTTP 422)${msg || detail ? `: ${msg || detail}` : ''}`);
      }
      if (status === 400 && msg) return new Error(`Metam recusou: ${msg}`);
      if (status) return new Error(`Metam respondeu HTTP ${status} em ${path}`);
      return new Error(`Metam inacessível (${err.code ?? err.message})`);
    }
    return err instanceof Error ? err : new Error(String(err));
  }
}

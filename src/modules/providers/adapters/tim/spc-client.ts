import axios, { AxiosError, AxiosInstance } from 'axios';
import { SpcSettings } from './spc-settings.js';

/** A SPC Manager pediu para esperar (HTTP 429/503). A coleta é adiada até `retryAt`. */
export class ProviderRateLimitError extends Error {
  constructor(
    message: string,
    readonly retryAt: Date,
  ) {
    super(message);
    this.name = 'ProviderRateLimitError';
  }
}

/** Limite de chamadas por coleta atingido: o restante fica para a próxima rodada. */
export class RequestBudgetExceeded extends Error {
  constructor() {
    super('Limite de chamadas por coleta atingido');
    this.name = 'RequestBudgetExceeded';
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function retryAfter(err: AxiosError): Date {
  const header = err.response?.headers?.['retry-after'];
  const raw = Array.isArray(header) ? header[0] : header;
  if (raw) {
    const secs = Number(raw);
    if (Number.isFinite(secs)) return new Date(Date.now() + Math.min(secs, 6 * 3600) * 1000);
    const at = new Date(String(raw));
    if (!Number.isNaN(at.getTime())) return at;
  }
  return new Date(Date.now() + 15 * 60_000);
}

/**
 * Cliente da API REST da SPC Manager. SOMENTE LEITURA: só existe o método GET, porque
 * não há ambiente de homologação e os dados são de produção. As chamadas são feitas uma
 * de cada vez, com espera mínima entre elas e um teto de chamadas por coleta.
 */
export class SpcClient {
  private readonly http: AxiosInstance;
  private calls = 0;
  private lastCallAt = 0;

  constructor(
    private readonly s: SpcSettings,
    credentials: Record<string, string>,
  ) {
    const baseURL = credentials.baseUrl || s.baseUrl;
    if (!baseURL) throw new Error('SPC Manager: URL base da API não configurada');
    const key = credentials.apiToken || credentials.apiKey;
    if (!key) throw new Error('SPC Manager: chave da API não cadastrada na conexão');
    const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': 'SigmaPi/1.0' };
    const params: Record<string, string> = {};
    if (s.auth.queryParam) params[s.auth.queryParam] = key;
    else headers[s.auth.header || 'Authorization'] = s.auth.scheme ? `${s.auth.scheme} ${key}` : key;
    this.http = axios.create({ baseURL, headers, params, timeout: s.limits.timeoutMs, maxRedirects: 2 });
  }

  get requestsMade(): number {
    return this.calls;
  }

  get budgetLeft(): number {
    return Math.max(0, this.s.limits.maxRequestsPerRun - this.calls);
  }

  async get<T = unknown>(path: string, params: Record<string, string | number> = {}): Promise<T> {
    if (this.calls >= this.s.limits.maxRequestsPerRun) throw new RequestBudgetExceeded();
    const wait = this.lastCallAt + this.s.limits.minRequestIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.calls++;
    this.lastCallAt = Date.now();
    try {
      const { data } = await this.http.get<T>(path, { params });
      return data;
    } catch (err) {
      if (axios.isAxiosError(err)) {
        const status = err.response?.status;
        if (status === 429 || status === 503) {
          throw new ProviderRateLimitError(`SPC Manager pediu para aguardar (HTTP ${status})`, retryAfter(err));
        }
        if (status === 401 || status === 403) {
          throw new Error(`SPC Manager recusou a chave (HTTP ${status}): confira se ela está ativa e não foi revogada`);
        }
        if (status === 404) throw new Error(`SPC Manager: endpoint não encontrado (${path}). Ajuste os caminhos na conexão`);
        if (status) throw new Error(`SPC Manager respondeu HTTP ${status} em ${path}`);
        throw new Error(`SPC Manager inacessível (${err.code ?? err.message})`);
      }
      throw err;
    }
  }
}

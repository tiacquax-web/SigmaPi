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
 * Cliente da API REST da SPC Manager. SOMENTE CONSULTA: não há homologação e os dados são
 * de produção. As rotas de consulta da SPC Manager são POST (o corpo leva os filtros), então
 * o cliente só chama as rotas de consulta configuradas (lista fechada) e nenhuma outra.
 * As chamadas são feitas uma de cada vez, com espera mínima entre elas e um teto por coleta.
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
    headers[s.auth.header || 'x-api-key'] = s.auth.scheme ? `${s.auth.scheme} ${key}` : key;
    this.http = axios.create({ baseURL, headers, timeout: s.limits.timeoutMs, maxRedirects: 0 });
    this.allowed = new Set([s.endpoints.latest, s.endpoints.detail, s.endpoints.alarms].filter(Boolean));
    this.origin = new URL(baseURL).origin;
  }

  private readonly origin: string;

  private async throttle(): Promise<void> {
    if (this.calls >= this.s.limits.maxRequestsPerRun) throw new RequestBudgetExceeded();
    const wait = this.lastCallAt + this.s.limits.minRequestIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.calls++;
    this.lastCallAt = Date.now();
  }

  /**
   * Health check (GET). Devolve o corpo também com HTTP 503, que a SPC Manager usa quando
   * o banco dela está fora, mas com o mesmo relatório JSON.
   */
  async health(): Promise<{ httpStatus: number; body: unknown }> {
    const path = this.s.endpoints.health;
    const url = path.startsWith('/') ? `${this.origin}${path}` : path;
    await this.throttle();
    try {
      const res = await this.http.get(url, { validateStatus: (st) => st === 200 || st === 503 });
      return { httpStatus: res.status, body: res.data };
    } catch (err) {
      throw this.translate(err, path);
    }
  }

  private readonly allowed: Set<string>;

  get requestsMade(): number {
    return this.calls;
  }

  get budgetLeft(): number {
    return Math.max(0, this.s.limits.maxRequestsPerRun - this.calls);
  }

  /** Consulta uma rota com os filtros (DataMedicao, CodInstalacao...). */
  async query<T = unknown>(path: string, params: Record<string, string> = {}): Promise<T> {
    if (!this.allowed.has(path)) throw new Error(`SPC Manager: rota fora da lista de consultas (${path})`);
    await this.throttle();
    try {
      if (this.s.method === 'GET') return (await this.http.get<T>(path, { params })).data;
      const body = this.s.request.wrapper ? { [this.s.request.wrapper]: params } : params;
      return (await this.http.post<T>(path, body, { headers: { 'Content-Type': 'application/json' } })).data;
    } catch (err) {
      throw this.translate(err, path);
    }
  }

  private translate(err: unknown, path: string): Error {
    if (axios.isAxiosError(err)) {
      const status = err.response?.status;
      if (status === 429 || status === 503) {
        return new ProviderRateLimitError(`SPC Manager pediu para aguardar (HTTP ${status})`, retryAfter(err));
      }
      if (status === 401 || status === 403) {
        return new Error(`SPC Manager recusou a chave (HTTP ${status}): confira se ela está ativa e não foi revogada`);
      }
      if (status === 400) {
        const detail = typeof err.response?.data === 'object' ? JSON.stringify(err.response?.data).slice(0, 300) : String(err.response?.data ?? '').slice(0, 300);
        return new Error(`SPC Manager recusou a consulta em ${path} (HTTP 400)${detail ? `: ${detail}` : ''}`);
      }
      if (status === 404) return new Error(`SPC Manager: endpoint não encontrado (${path}). Ajuste os caminhos na conexão`);
      if (status) return new Error(`SPC Manager respondeu HTTP ${status} em ${path}`);
      return new Error(`SPC Manager inacessível (${err.code ?? err.message})`);
    }
    return err instanceof Error ? err : new Error(String(err));
  }
}

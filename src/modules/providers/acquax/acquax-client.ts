import { ACQUAX_DEFAULT_BASE_URL } from './acquax-mapper.js';

export interface AcquaxResponse {
  received?: number;
  created?: number;
  duplicates?: number;
  errors?: { index?: number; message?: string; error?: string; [k: string]: unknown }[];
  summary?: string;
}

/** Erro da API do AcquaX. `retry` = vale reenviar depois (rede ou erro interno). */
export class AcquaxError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly retry: boolean,
    readonly body?: AcquaxResponse,
  ) {
    super(message);
  }
}

/** Cliente mínimo da API de telemetria do AcquaX Control (Bearer ak_<id>_<segredo>). */
export class AcquaxClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string = ACQUAX_DEFAULT_BASE_URL,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  /** Envia um lote. 200 (algo gravado) e 422 (nada aceito) devolvem a resposta; o resto lança erro. */
  async post(path: string, body: unknown): Promise<{ status: number; body: AcquaxResponse }> {
    if (!this.apiKey) throw new AcquaxError('Chave da API do AcquaX não cadastrada', null, false);
    const url = `${this.baseUrl.replace(/\/+$/, '')}${path}`;
    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      throw new AcquaxError(`AcquaX inacessível: ${err instanceof Error ? err.message : String(err)}`, null, true);
    }
    const text = await res.text();
    let parsed: AcquaxResponse = {};
    try {
      parsed = text ? (JSON.parse(text) as AcquaxResponse) : {};
    } catch {
      /* corpo não-JSON: usa o texto na mensagem */
    }
    if (res.status === 200 || res.status === 201 || res.status === 422) return { status: res.status, body: parsed };
    const detail = parsed.summary ?? (parsed as { message?: string }).message ?? text.slice(0, 300);
    const why: Record<number, string> = {
      400: 'corpo recusado',
      401: 'chave inválida',
      403: 'chave sem permissão, IP ou condomínio não liberado',
      413: 'lote grande demais',
    };
    throw new AcquaxError(
      `AcquaX respondeu ${res.status}${why[res.status] ? ` (${why[res.status]})` : ''}${detail ? `: ${detail}` : ''}`,
      res.status,
      res.status >= 500 || res.status === 429,
      parsed,
    );
  }
}

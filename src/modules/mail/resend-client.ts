export interface DnsRecord {
  type: string;
  name: string;
  value: string;
  priority?: number;
  /** verified quando já foi encontrado no DNS. */
  status: string;
}

export interface ProviderDomain {
  id: string;
  name: string;
  status: string;
  records?: (DnsRecord & { record?: string })[];
}

export class ResendError extends Error {
  constructor(
    readonly status: number,
    readonly kind: string,
    message: string,
  ) {
    super(message);
  }
}

/** API de domínios do serviço de envio (Resend). Os e-mails saem por SMTP, em MailerService. */
export class ResendClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
  ) {}

  private async call<T>(method: string, path: string, body?: object): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    }).catch((e) => {
      throw new ResendError(0, 'network', `Sem conexão com o serviço de envio: ${e instanceof Error ? e.message : e}`);
    });
    const json = (await res.json().catch(() => ({}))) as { name?: string; message?: string };
    if (!res.ok) throw new ResendError(res.status, json.name ?? 'error', json.message ?? `HTTP ${res.status}`);
    return json as T;
  }

  /** Também confere a chave: as limitadas a envio não listam domínios. */
  async listDomains(): Promise<ProviderDomain[]> {
    return (await this.call<{ data?: ProviderDomain[] }>('GET', '/domains')).data ?? [];
  }
  getDomain(id: string) {
    return this.call<ProviderDomain>('GET', `/domains/${encodeURIComponent(id)}`);
  }
  createDomain(name: string) {
    return this.call<ProviderDomain>('POST', '/domains', { name, region: 'sa-east-1' });
  }
  verifyDomain(id: string) {
    return this.call('POST', `/domains/${encodeURIComponent(id)}/verify`);
  }
  deleteDomain(id: string) {
    return this.call('DELETE', `/domains/${encodeURIComponent(id)}`);
  }
}

/** Limite simples por chave (IP) numa janela de tempo, em memória. */
export class RateLimit {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  take(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    const ok = recent.length < this.max;
    if (ok) recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.some((t) => now - t < this.windowMs)) this.hits.delete(k);
    return ok;
  }
}

/**
 * Endereço do painel usado no link. O host da requisição só vale se for um domínio cadastrado da
 * empresa: ele vem de quem chamou e, sem essa conferência, o e-mail poderia levar a outro site.
 */
export function panelBase(o: { host: string; domains: string[]; panelUrl?: string; port: number }): string {
  const host = o.host.toLowerCase().split(':')[0].trim();
  const own = o.domains.map((d) => d.toLowerCase());
  if (host && own.includes(host)) return `https://${host}`;
  if (o.panelUrl) return o.panelUrl.replace(/\/+$/, '');
  if (own[0]) return `https://${own[0]}`;
  return `http://localhost:${o.port}`;
}

/** O código vai depois do #, que o navegador não envia ao servidor (não fica em registros de acesso). */
export function resetUrl(base: string, tenantSlug: string | null, token: string): string {
  return `${base}/redefinir-senha${tenantSlug ? `?empresa=${encodeURIComponent(tenantSlug)}` : ''}#${token}`;
}

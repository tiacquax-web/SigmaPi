type Req = { headers: Record<string, unknown>; socket?: { remoteAddress?: string } };

/** IP de quem chamou (o Caddy preenche x-forwarded-for). */
export function clientIp(req: Req): string | null {
  const fwd = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
  return (fwd || req.socket?.remoteAddress || '').slice(0, 64) || null;
}

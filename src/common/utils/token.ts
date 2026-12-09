import { createHmac, timingSafeEqual } from 'crypto';

/**
 * JWT HS256 mínimo (sem dependências). Usado nas sessões do painel web.
 */
export interface TokenPayload {
  sub: string;
  role: string;
  name?: string;
  iat?: number;
  exp?: number;
}

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64url');

export function signToken(payload: TokenPayload, secret: string, ttlSeconds: number, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const header = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(JSON.stringify({ ...payload, iat, exp: iat + ttlSeconds }));
  const sig = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

/** Devolve o payload se a assinatura e a validade estiverem corretas; senão null. */
export function verifyToken(token: string, secret: string, now = Date.now()): TokenPayload | null {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = createHmac('sha256', secret).update(`${header}.${body}`).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const h = JSON.parse(Buffer.from(header, 'base64url').toString());
    if (h.alg !== 'HS256') return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as TokenPayload;
    if (!payload.sub || (payload.exp && payload.exp * 1000 < now)) return null;
    return payload;
  } catch {
    return null;
  }
}

import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password.js';
import { signToken, verifyToken } from './token.js';

describe('senhas', () => {
  it('confere a senha certa e recusa a errada', async () => {
    const h = await hashPassword('s3nha-forte');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('s3nha-forte', h)).toBe(true);
    expect(await verifyPassword('outra', h)).toBe(false);
    expect(await verifyPassword('x', 'lixo')).toBe(false);
  });
});

describe('tokens', () => {
  const secret = 'segredo';
  it('assina e valida', () => {
    const t = signToken({ sub: 'u1', role: 'admin' }, secret, 60);
    expect(verifyToken(t, secret)?.sub).toBe('u1');
  });
  it('recusa assinatura errada, adulteração e expirado', () => {
    const t = signToken({ sub: 'u1', role: 'viewer' }, secret, 60);
    expect(verifyToken(t, 'outro')).toBeNull();
    const [h, , s] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'u1', role: 'admin', exp: 9e9 })).toString('base64url');
    expect(verifyToken(`${h}.${forged}.${s}`, secret)).toBeNull();
    expect(verifyToken(t, secret, Date.now() + 120_000)).toBeNull();
    expect(verifyToken('a.b', secret)).toBeNull();
  });
});

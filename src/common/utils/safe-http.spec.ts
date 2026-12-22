import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { assertAllowedUrl, assertPublicHost, isPrivateAddress, safeHttpClient } from './safe-http.js';

afterEach(() => {
  delete process.env.ALLOW_PRIVATE_PROVIDER_HOSTS;
});

describe('safe-http', () => {
  it('reconhece endereços internos em todas as formas', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:7f00:1']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111']) expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it('recusa endereços internos digitados, inclusive em decimal e IPv6', () => {
    for (const u of ['http://localhost:5432', 'http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://db.internal/']) {
      expect(() => assertAllowedUrl(u), u).toThrow(/rede interna/);
    }
    expect(() => assertAllowedUrl('file:///etc/passwd')).toThrow(/começar com/);
    expect(assertAllowedUrl('https://api.exemplo.com/v1').hostname).toBe('api.exemplo.com');
  });

  it('confere o IP já resolvido na hora da conexão', async () => {
    const server = createServer((_q, r) => r.end('segredo')).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    await expect(safeHttpClient().get(url)).rejects.toThrow(/rede interna/);
    await expect(assertPublicHost('127.0.0.1')).rejects.toThrow(/rede interna/);
    process.env.ALLOW_PRIVATE_PROVIDER_HOSTS = 'true';
    expect((await safeHttpClient().get(url)).data).toBe('segredo');
    server.close();
  });
});

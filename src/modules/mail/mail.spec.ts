import { describe, expect, it } from 'vitest';
import { SecretBox } from '../../common/utils/secret-box.js';
import { domainOf, domainsOverlap, isWebmail, parseAddress } from './mail-domain.js';
import { explainMailError, isTemporary } from './mail-errors.js';
import { isPublicAddress } from './mail-host.js';

describe('senha guardada', () => {
  const box = new SecretBox('chave-do-servidor');
  it('abre só com a mesma chave e na mesma empresa', () => {
    const sealed = box.seal('s3nha ção', 'empresa-a');
    expect(sealed).not.toContain('s3nha');
    expect(box.open(sealed, 'empresa-a')).toBe('s3nha ção');
    expect(() => box.open(sealed, 'empresa-b')).toThrow();
    expect(() => new SecretBox('outra').open(sealed, 'empresa-a')).toThrow();
    expect(box.seal('s3nha ção', 'empresa-a')).not.toBe(sealed);
  });
  it('recusa valor alterado', () => {
    const raw = Buffer.from(box.seal('abc', 'a').slice(3), 'base64url');
    raw[raw.length - 1] ^= 1;
    expect(() => box.open(`v1.${raw.toString('base64url')}`, 'a')).toThrow();
  });
});

describe('servidor informado pela empresa', () => {
  it('não alcança a rede interna', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.18.0.2', '192.168.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:0:1::', 'x']) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '2600:1f1e::1', '2001:4860:4860::8888']) expect(isPublicAddress(ip), ip).toBe(true);
  });
});

describe('domínio do remetente', () => {
  it('separa endereço, domínio e nome', () => {
    expect(domainOf('Avisos@Empresa.com.br')).toBe('empresa.com.br');
    expect(parseAddress('SigmaPi <avisos@sigmapi.com.br>')).toEqual({ name: 'SigmaPi', address: 'avisos@sigmapi.com.br' });
    expect(parseAddress('a@b.com')).toEqual({ address: 'a@b.com' });
  });
  it('recusa provedores abertos e domínios de terceiros', () => {
    expect(isWebmail('gmail.com')).toBe(true);
    expect(isWebmail('yahoo.com.br')).toBe(true);
    expect(isWebmail('meugmail.com')).toBe(false);
    expect(domainsOverlap('x.sigmapi.com.br', 'sigmapi.com.br')).toBe(true);
    expect(domainsOverlap('xsigmapi.com.br', 'sigmapi.com.br')).toBe(false);
  });
});

describe('explicação dos erros', () => {
  const err = (o: object) => Object.assign(new Error('x'), o);
  it('porta bloqueada, senha errada e espera', () => {
    expect(explainMailError(err({ code: 'ETIMEDOUT' }), 587)).toContain('2525');
    expect(explainMailError(err({ code: 'ETIMEDOUT' }), 2525)).not.toContain('bloquear');
    expect(explainMailError(err({ code: 'EAUTH', responseCode: 535 }))).toContain('senha');
    expect(isTemporary(err({ responseCode: 451 }))).toBe(true);
    expect(isTemporary(err({ code: 'EAUTH', responseCode: 454 }))).toBe(false);
    expect(isTemporary(err({ responseCode: 550 }))).toBe(false);
  });
});

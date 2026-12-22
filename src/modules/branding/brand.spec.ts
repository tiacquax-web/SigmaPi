import { describe, expect, it } from 'vitest';
import { CondoBrandSource, inkOn, mergeFields, resolveBrand } from './brand.js';
import { isPublicAddress, loadLogo, parseImage } from './logo-image.js';

const tenant = {
  id: 't1',
  name: 'Hidro Gestão Ltda',
  isPlatform: false,
  branding: { productName: 'Hidro', logoUrl: 'https://x.com/h.png', primaryColor: '#0f9d58', secondaryColor: '#123456', emailFrom: 'a@hidro.com', footerText: 'Rodapé Hidro' },
  profile: { document: '11.111.111/0001-11', phone: '(11) 4000-0000', email: 'contato@hidro.com' },
};
const condo = (branding: CondoBrandSource['branding']): CondoBrandSource => ({
  id: 'c1', name: 'Residencial Sol', document: '22.222.222/0001-22', address: 'Rua A, 10', city: 'Santos', branding, profile: { state: 'SP', zipCode: '11000-000' },
});

describe('resolveBrand', () => {
  it('condomínio sem marca usa a da empresa, mas leva os próprios dados', () => {
    const b = resolveBrand(tenant, condo({}));
    expect(b).toMatchObject({ source: 'tenant', displayName: 'Hidro', logoUrl: 'https://x.com/h.png', primaryColor: '#0f9d58', emailFromName: 'Hidro', supportEmail: 'contato@hidro.com' });
    expect(b.condominium).toMatchObject({ name: 'Residencial Sol', document: '22.222.222/0001-22', addressLine: 'Rua A, 10 · Santos/SP · CEP 11000-000' });
    expect(b.company.document).toBe('11.111.111/0001-11');
  });

  it('logo próprio traz o nome do condomínio; o resto continua da empresa', () => {
    const b = resolveBrand(tenant, condo({ logoUrl: 'https://x.com/sol.png' }));
    expect(b).toMatchObject({ source: 'condominium', displayName: 'Residencial Sol', logoUrl: 'https://x.com/sol.png', primaryColor: '#0f9d58', emailFromName: 'Residencial Sol', emailFrom: 'a@hidro.com', footerText: 'Rodapé Hidro' });
  });

  it('nome próprio sem logo não leva o logo da empresa', () => {
    expect(resolveBrand(tenant, condo({ displayName: 'Sol' })).logoUrl).toBeNull();
  });

  it('cor própria não se mistura com a secundária da empresa', () => {
    expect(resolveBrand(tenant, condo({ primaryColor: '#aa0000' }))).toMatchObject({ source: 'tenant', primaryColor: '#aa0000', secondaryColor: '#aa0000' });
  });

  it('empresa sem nada usa os padrões', () => {
    expect(resolveBrand({ ...tenant, branding: {}, profile: {} })).toMatchObject({ displayName: 'Hidro Gestão Ltda', primaryColor: '#257de0', logoUrl: null, condominium: null });
  });
});

describe('mergeFields', () => {
  it('vazio apaga, undefined mantém', () => {
    expect(mergeFields({ a: '1', b: '2', c: '3' }, { a: '', b: undefined, c: null, d: '4' })).toEqual({ b: '2', d: '4' });
  });
});

it('inkOn escolhe texto legível', () => {
  expect(inkOn('#ffee00')).toBe('#111111');
  expect(inkOn('#0f3d58')).toBe('#ffffff');
});

describe('logo', () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  it('lê PNG e JPEG e recusa o resto', async () => {
    expect(await loadLogo(`data:image/png;base64,${png}`)).toMatchObject({ format: 'png', width: 1, height: 1 });
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 40, 0, 120, 3, 0, 0, 0]);
    expect(parseImage(jpg)).toMatchObject({ format: 'jpeg', width: 120, height: 40 });
    expect(await loadLogo(`data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`)).toBeNull();
  });
  it('recusa PNG cortado ou corrompido', () => {
    const ok = Buffer.from(png, 'base64');
    expect(parseImage(ok.subarray(0, ok.length - 20))).toBeNull();
    const bad = Buffer.from(ok);
    bad.fill(0xff, 41, 50);
    expect(parseImage(bad)).toBeNull();
    expect(parseImage(Buffer.concat([ok.subarray(0, 30), Buffer.alloc(500)]))).toBeNull();
  });
  it('não busca em endereço interno', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.0.1', '::1', '::ffff:10.0.0.1']) expect(isPublicAddress(ip)).toBe(false);
    expect(isPublicAddress('8.8.8.8')).toBe(true);
    await expect(loadLogo('https://169.254.169.254/x.png')).rejects.toThrow('não permitido');
    await expect(loadLogo('https://localhost/x.png')).rejects.toThrow('não permitido');
  });
});

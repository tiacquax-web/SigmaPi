import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { AppIconService, IconBrand, iconLetter } from './app-icon.service.js';
import { isPublicAddress } from './remote-image.js';

const brand = (o: Partial<IconBrand> = {}): IconBrand => ({ slug: 'hidro', productName: 'Hidro', logoUrl: null, iconUrl: null, primaryColor: '#0f9d58', isPlatform: false, iconVersion: '1', ...o });
const svg = (s: string) => `data:image/svg+xml;base64,${Buffer.from(s).toString('base64')}`;
async function pixels(png: Buffer) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { info, at: (x: number, y: number) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)] };
}

describe('ícone do aplicativo', () => {
  const svc = new AppIconService();
  it('sem logo: inicial sobre a cor da empresa', async () => {
    const p = await pixels(await svc.render(brand(), 'any-192'));
    expect([p.info.width, p.info.height]).toEqual([192, 192]);
    expect(p.at(2, 2)).toEqual([15, 157, 88, 255]);
    expect(p.at(96, 96)).toEqual([255, 255, 255, 255]); // travessa do H
  });
  it('logo clara e transparente fica sobre a cor da marca, não sobre branco', async () => {
    const logoUrl = svg('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><rect x="40" y="10" width="120" height="40" fill="#fff"/></svg>');
    const p = await pixels(await svc.render(brand({ logoUrl, iconVersion: '2' }), 'any-512'));
    expect(p.at(5, 5)).toEqual([15, 157, 88, 255]);
    expect(p.at(256, 256)).toEqual([255, 255, 255, 255]);
  });
  it('ícone próprio ocupa tudo e, no recorte do Android, continua a cor da borda', async () => {
    const iconUrl = svg('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#102030"/></svg>');
    expect((await pixels(await svc.render(brand({ iconUrl, iconVersion: '3' }), 'any-192'))).at(1, 1)).toEqual([16, 32, 48, 255]);
    expect((await pixels(await svc.render(brand({ iconUrl, iconVersion: '3' }), 'maskable-192'))).at(1, 1)).toEqual([16, 32, 48, 255]);
  });
  it('imagem estragada ou da rede interna cai na inicial', async () => {
    for (const [i, logoUrl] of ['data:image/png;base64,AAAA', 'https://127.0.0.1/logo.png', 'https://localhost/logo.png'].entries()) {
      expect((await pixels(await svc.render(brand({ logoUrl, iconVersion: `e${i}` }), 'any-192'))).at(2, 2)).toEqual([15, 157, 88, 255]);
    }
  });
  it('inicial sem acento e σ para a plataforma', () => {
    expect(iconLetter({ productName: 'Águas do Sul', isPlatform: false })).toBe('A');
    expect(iconLetter({ productName: 'SigmaPi', isPlatform: true })).toBe('σ');
  });
});

describe('download da logo', () => {
  it('só aceita endereços da internet pública', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '172.20.0.1', '192.168.0.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '2002:a00:1::', 'x']) expect(isPublicAddress(ip), ip).toBe(false);
    for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111']) expect(isPublicAddress(ip), ip).toBe(true);
  });
});

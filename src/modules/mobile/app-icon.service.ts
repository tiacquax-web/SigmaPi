import { Injectable, Logger } from '@nestjs/common';
import sharp from 'sharp';
import { DEFAULT_PRIMARY, inkOn } from '../branding/brand.js';
import { downloadImage } from '../branding/logo-image.js';
import type { PublicBranding } from '../tenants/tenants.service.js';
import { GLYPHS } from './glyphs.js';

export type IconBrand = Pick<PublicBranding, 'slug' | 'productName' | 'logoUrl' | 'iconUrl' | 'primaryColor' | 'isPlatform' | 'iconVersion' | 'condominiumId'>;

/** any = ícone comum; maskable = com folga para o recorte do Android; badge = silhueta da barra de status. */
export const ICON_NAMES = ['any-180', 'any-192', 'any-512', 'maskable-192', 'maskable-512', 'badge-96'] as const;
export type IconName = (typeof ICON_NAMES)[number];

/** Identifica a marca nos endereços públicos do aplicativo. */
export function brandQuery(brand: Pick<IconBrand, 'slug' | 'condominiumId'>) {
  return `empresa=${encodeURIComponent(brand.slug)}${brand.condominiumId ? `&condominio=${brand.condominiumId}` : ''}`;
}

export function appIconUrl(brand: Pick<IconBrand, 'slug' | 'iconVersion' | 'condominiumId'>, name: IconName) {
  return `/api/public/app/icons/${name}.png?${brandQuery(brand)}&v=${brand.iconVersion}`;
}

/** Inicial mostrada no ícone (a mesma do painel): sem acento, e σ para a SigmaPi. */
export function iconLetter(brand: Pick<IconBrand, 'productName' | 'isPlatform'>): string {
  if (brand.isPlatform) return 'σ';
  const chars = brand.productName.normalize('NFD').toUpperCase();
  return [...chars].find((c) => c in GLYPHS) ?? 'σ';
}

function letterSvg(letter: string, size: number, background: string | null, ink: string, height: number) {
  const g = GLYPHS[letter];
  const scale = Math.min((size * height) / g.h, (size * 0.62) / g.w);
  const x = (size - g.w * scale) / 2;
  const y = (size - g.h * scale) / 2;
  const bg = background ? `<rect width="${size}" height="${size}" fill="${background}"/>` : '';
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${bg}<path transform="translate(${x} ${y}) scale(${scale})" d="${g.d}" fill="${ink}"/></svg>`,
  );
}

/** Fundo do ícone: a cor da borda da imagem; se for transparente, branco, ou a cor da marca se a logo for clara. */
async function backgroundFor(image: Buffer, primary: string): Promise<string> {
  const { data } = await sharp(image, { limitInputPixels: 50e6 }).resize(48, 48, { fit: 'fill' }).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (data[3] > 250) return `#${data.subarray(0, 3).toString('hex')}`;
  let sum = 0;
  let weight = 0;
  for (let i = 0; i < data.length; i += 4) {
    sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) * data[i + 3];
    weight += data[i + 3];
  }
  return weight && sum / weight > 215 ? primary : '#ffffff';
}

const FAIL_MS = 5 * 60_000;
const MAX_CACHED = 300;

/** Ícones PNG do aplicativo instalado, montados a partir da marca da empresa. */
@Injectable()
export class AppIconService {
  private readonly logger = new Logger(AppIconService.name);
  private readonly cache = new Map<string, { png: Promise<Buffer>; until: number }>();

  render(brand: IconBrand, name: IconName): Promise<Buffer> {
    const key = `${brand.slug}|${brand.condominiumId ?? ''}|${brand.iconVersion}|${name}`;
    const hit = this.cache.get(key);
    if (hit && hit.until > Date.now()) return hit.png;
    const entry: { png: Promise<Buffer>; until: number } = { until: Infinity, png: Promise.resolve(Buffer.alloc(0)) };
    entry.png = this.draw(brand, name, () => (entry.until = Date.now() + FAIL_MS));
    entry.png.catch(() => this.cache.delete(key));
    if (this.cache.size >= MAX_CACHED) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, entry);
    return entry.png;
  }

  private async draw(brand: IconBrand, name: IconName, onFallback: () => void): Promise<Buffer> {
    const [kind, px] = name.split('-');
    const size = Number(px);
    const letter = iconLetter(brand);
    // A barra de status do Android só usa a transparência: silhueta branca.
    if (kind === 'badge') return sharp(letterSvg(letter, size, null, '#ffffff', 0.78)).png().toBuffer();

    const primary = brand.primaryColor ?? DEFAULT_PRIMARY;
    const src = brand.iconUrl ?? brand.logoUrl;
    if (src) {
      try {
        const image = src.startsWith('data:') ? Buffer.from(src.slice(src.indexOf(',') + 1), 'base64') : await downloadImage(src);
        const background = await backgroundFor(image, primary);
        // Ícone próprio ocupa tudo; a logo ganha respiro; no maskable o conteúdo fica no círculo central.
        const ratio = kind === 'maskable' ? (brand.iconUrl ? 0.8 : 0.62) : brand.iconUrl ? 1 : 0.78;
        const inner = Math.round(size * ratio);
        const picture = await sharp(image, { limitInputPixels: 50e6 }).resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
        return await sharp({ create: { width: size, height: size, channels: 3, background } }).composite([{ input: picture }]).png().toBuffer();
      } catch (e) {
        this.logger.warn(`Logo de ${brand.slug} não pôde virar ícone: ${e instanceof Error ? e.message : e}`);
        onFallback();
      }
    }
    return sharp(letterSvg(letter, size, primary, inkOn(primary), kind === 'maskable' ? 0.42 : 0.54)).png().toBuffer();
  }
}

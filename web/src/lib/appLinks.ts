import { DEMO } from './api';
import type { Brand } from './types';

function setLink(rel: string, href: string) {
  let el = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement('link');
    el.rel = rel;
    document.head.append(el);
  }
  if (el.getAttribute('href') !== href) el.href = href;
}

/** Aplicativo instalável, ícone da aba e ícone do iPhone com a marca da empresa (ou do condomínio do síndico). */
export function applyAppLinks(brand: Brand) {
  if (DEMO || !brand.iconVersion) return;
  const condo = brand.condominiumId ? `&condominio=${brand.condominiumId}` : '';
  const q = `empresa=${encodeURIComponent(brand.slug)}${condo}&v=${brand.iconVersion}`;
  setLink('manifest', `/api/public/app/manifest.webmanifest?${q}`);
  setLink('icon', `/api/public/app/icons/any-192.png?${q}`);
  setLink('apple-touch-icon', `/api/public/app/icons/any-180.png?${q}`);
  let title = document.head.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');
  if (!title) {
    title = document.createElement('meta');
    title.name = 'apple-mobile-web-app-title';
    document.head.append(title);
  }
  title.content = brand.productName;
}

import { createContext, ReactNode, useContext, useEffect, useState } from 'react';
import { api } from './api';
import { useAuth } from './auth';
import type { Brand } from './types';

/** Marca padrão (SigmaPi), usada até a da empresa carregar. */
export const DEFAULT_BRAND: Brand = {
  tenantId: '',
  slug: 'sigmapi',
  name: 'SigmaPi',
  productName: 'SigmaPi',
  logoUrl: null,
  primaryColor: null,
  supportEmail: null,
  isPlatform: true,
};

const Ctx = createContext<Brand>(DEFAULT_BRAND);

/**
 * Marca da empresa: antes do login vem do endereço acessado (domínio próprio ou ?empresa=);
 * depois, da empresa do usuário. Aplica nome na aba e cor principal no painel.
 */
export function BrandingProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [publicBrand, setPublicBrand] = useState<Brand | null>(null);

  useEffect(() => {
    if (user?.tenant) return;
    const ref = new URLSearchParams(window.location.search).get('empresa');
    api
      .get<Brand>('/public/branding', { tenant: ref })
      .then(setPublicBrand)
      .catch(() => setPublicBrand(null));
  }, [user?.tenant]);

  const brand = user?.tenant ?? publicBrand ?? DEFAULT_BRAND;

  useEffect(() => applyBrand(brand), [brand.productName, brand.primaryColor]);

  return <Ctx.Provider value={brand}>{children}</Ctx.Provider>;
}

/** Marca de um condomínio dentro do painel da empresa (ex.: tela do leiturista). Ao sair, volta a da empresa. */
export function BrandScope({ brand, children }: { brand: Partial<Brand> | null; children: ReactNode }) {
  const parent = useBrand();
  const merged = brand ? { ...parent, ...brand } : parent;
  useEffect(() => {
    applyBrand(merged);
    return () => applyBrand(parent);
  }, [merged.productName, merged.primaryColor, parent]);
  return <Ctx.Provider value={merged}>{children}</Ctx.Provider>;
}

/** Nome na aba e cor principal. */
function applyBrand(brand: Pick<Brand, 'productName' | 'primaryColor'>) {
  document.title = brand.productName;
  const root = document.documentElement.style;
  const c = brand.primaryColor;
  if (c && /^#[0-9a-f]{6}$/i.test(c)) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    root.setProperty('--accent', c);
    root.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, 0.12)`);
    // Texto sobre a cor: branco em cores escuras, quase preto nas claras.
    root.setProperty('--accent-ink', 0.2126 * r + 0.7152 * g + 0.0722 * b > 165 ? '#111111' : '#ffffff');
  } else {
    ['--accent', '--accent-soft', '--accent-ink'].forEach((p) => root.removeProperty(p));
  }
}

export function useBrand() {
  return useContext(Ctx);
}

import { createContext, ReactNode, useContext, useEffect, useState } from 'react';
import { api } from './api';
import { applyAppLinks } from './appLinks';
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

const LAST_BRAND = 'sigmapi.brand';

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
    // Sessão vencida: volta para o login com a marca da última empresa usada neste aparelho.
    const q = new URLSearchParams(window.location.search);
    const last = new URLSearchParams(q.has('empresa') ? q : (localStorage.getItem(LAST_BRAND) ?? ''));
    api
      .get<Brand>('/public/branding', { tenant: last.get('empresa'), condominio: last.get('condominio') })
      .then(setPublicBrand)
      .catch(() => setPublicBrand(null));
  }, [user?.tenant]);

  useEffect(() => {
    if (user?.tenant && !user.actingAsTenant) {
      const { slug, condominiumId } = user.tenant;
      localStorage.setItem(LAST_BRAND, new URLSearchParams({ empresa: slug, ...(condominiumId ? { condominio: condominiumId } : {}) }).toString());
    }
  }, [user]);

  const brand = user?.tenant ?? publicBrand ?? DEFAULT_BRAND;

  useEffect(() => applyBrand(brand), [brand.productName, brand.primaryColor]);
  useEffect(() => applyAppLinks(brand), [brand]);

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

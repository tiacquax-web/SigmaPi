import { createHash } from 'crypto';
import type { Tenant } from '../tenants/tenant.entity.js';

/** Dados cadastrais e contatos (empresa contratante ou condomínio). */
export interface OrgProfile {
  legalName?: string;
  document?: string;
  email?: string;
  phone?: string;
  whatsapp?: string;
  website?: string;
  address?: string;
  city?: string;
  state?: string;
  zipCode?: string;
}

export const PROFILE_KEYS = ['legalName', 'document', 'email', 'phone', 'whatsapp', 'website', 'address', 'city', 'state', 'zipCode'] as const satisfies readonly (keyof OrgProfile)[];

/** Marca própria do condomínio. O que ficar vazio usa a da empresa. */
export interface CondoBranding {
  /** Nome exibido (padrão: nome do condomínio, se ele tiver logo próprio; senão o da empresa). */
  displayName?: string;
  logoUrl?: string;
  /** Ícone quadrado do aplicativo no celular (padrão: o logo). */
  iconUrl?: string;
  primaryColor?: string;
  secondaryColor?: string;
  emailFromName?: string;
  /** Texto do rodapé dos documentos e e-mails. */
  footerText?: string;
}

/** Empresa ou condomínio pronto para mostrar num documento (campo vazio = null). */
export type BrandOrg = { id: string; name: string; logoUrl: string | null; addressLine: string | null } & Record<(typeof PROFILE_KEYS)[number], string | null>;

/** Marca já resolvida: é só usar os campos, sem conferir de onde cada um veio. */
export interface ResolvedBrand {
  /** 'condominium' quando o condomínio tem logo ou nome próprios. */
  source: 'tenant' | 'condominium';
  displayName: string;
  logoUrl: string | null;
  /** Ícone próprio do aplicativo; null = montar com o logo ou a inicial. */
  iconUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  /** Contato de suporte: sempre o da empresa contratante, que atende o sistema. */
  supportEmail: string | null;
  supportPhone: string | null;
  footerText: string | null;
  emailFromName: string;
  /** Endereço do remetente: só da empresa (precisa ser aceito pelo servidor SMTP). */
  emailFrom: string | null;
  showPoweredBy: boolean;
  company: BrandOrg;
  condominium: BrandOrg | null;
}

export interface CondoBrandSource {
  id: string;
  name: string;
  document: string | null;
  address: string | null;
  city: string | null;
  branding: CondoBranding | null;
  profile: OrgProfile | null;
}

export const DEFAULT_PRIMARY = '#257de0';

function org(id: string, name: string, logoUrl: string | undefined, p: OrgProfile): BrandOrg {
  const fields = Object.fromEntries(PROFILE_KEYS.map((k) => [k, p[k]?.trim() || null])) as Record<(typeof PROFILE_KEYS)[number], string | null>;
  const cityState = [fields.city, fields.state].filter(Boolean).join('/');
  const addressLine = [fields.address, cityState, fields.zipCode && `CEP ${fields.zipCode}`].filter(Boolean).join(' · ') || null;
  return { id, name, logoUrl: logoUrl || null, ...fields, addressLine };
}

/** Junta a marca da empresa com a do condomínio, campo a campo. */
export function resolveBrand(tenant: Pick<Tenant, 'id' | 'name' | 'branding' | 'profile' | 'isPlatform'>, condo?: CondoBrandSource | null): ResolvedBrand {
  const t = tenant.branding ?? {};
  const c = condo?.branding ?? {};
  const tenantName = t.productName || tenant.name;
  const own = !!(c.logoUrl || c.displayName);
  const displayName = c.displayName || (c.logoUrl && condo ? condo.name : tenantName);
  const primaryColor = c.primaryColor || t.primaryColor || DEFAULT_PRIMARY;
  return {
    source: own ? 'condominium' : 'tenant',
    displayName,
    // Condomínio com nome próprio e sem logo não leva o logo da empresa ao lado do nome dele.
    logoUrl: c.logoUrl || (c.displayName ? null : t.logoUrl) || null,
    // O ícone da empresa não acompanha um condomínio que tem nome ou logo próprios.
    iconUrl: c.iconUrl || (own ? null : t.iconUrl) || null,
    primaryColor,
    // Cor principal própria sem secundária não se mistura com a secundária da empresa.
    secondaryColor: c.secondaryColor || (c.primaryColor ? c.primaryColor : t.secondaryColor) || primaryColor,
    supportEmail: t.supportEmail || tenant.profile?.email || null,
    supportPhone: tenant.profile?.phone || tenant.profile?.whatsapp || null,
    footerText: c.footerText || t.footerText || null,
    emailFromName: c.emailFromName || (own ? displayName : t.emailFromName || tenantName),
    emailFrom: t.emailFrom || null,
    showPoweredBy: !tenant.isPlatform && !!t.showPoweredBy,
    company: org(tenant.id, tenant.name, t.logoUrl, tenant.profile ?? {}),
    condominium: condo
      ? org(condo.id, condo.name, c.logoUrl, { ...condo.profile, document: condo.document ?? undefined, address: condo.address ?? undefined, city: condo.city ?? undefined })
      : null,
  };
}

/** Muda quando o ícone do aplicativo muda (entra na URL, para não ficar preso em cache). */
export function iconVersion(b: { productName: string; logoUrl: string | null; iconUrl: string | null; primaryColor: string | null }): string {
  return createHash('sha256').update(JSON.stringify([b.productName, b.logoUrl, b.iconUrl, b.primaryColor])).digest('hex').slice(0, 10);
}

/** Junta o salvo com o enviado; campo vazio ('' ou null) apaga. */
export function mergeFields<T extends object>(saved: T | null | undefined, patch: object | undefined): T {
  const out: Record<string, unknown> = { ...saved };
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (v === undefined) continue;
    if (v === '' || v === null) delete out[k];
    else out[k] = v;
  }
  return out as T;
}

/** Texto legível sobre a cor: branco nas escuras, quase preto nas claras (mesma regra do painel). */
export function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 165 ? '#111111' : '#ffffff';
}

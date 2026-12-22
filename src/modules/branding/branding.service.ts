import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import { runWithTenant } from '../../common/tenancy/tenant-context.js';
import { PublicBranding, TenantsService } from '../tenants/tenants.service.js';
import { CondoBrandSource, CondoBranding, DEFAULT_PRIMARY, iconVersion, mergeFields, OrgProfile, ResolvedBrand, resolveBrand } from './brand.js';
import type { UpdateCondoBrandingDto } from './dto/branding.dto.js';
import { loadLogo, LogoImage } from './logo-image.js';

/**
 * Marca a usar em telas, e-mails, planilhas e PDFs. Injetável em qualquer módulo (global):
 *   const brand = await branding.forCondominium(condominiumId); // condomínio sem marca usa a da empresa
 *   const logo = await branding.logoImage(brand);               // PNG/JPEG pronto para PDF, ou null
 */
@Injectable()
export class BrandingService {
  private readonly logger = new Logger(BrandingService.name);
  private readonly logos = new Map<string, { image: LogoImage | null; until: number }>();

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly tenants: TenantsService,
  ) {}

  /** Marca da empresa da operação atual. */
  async forTenant(): Promise<ResolvedBrand> {
    return resolveBrand(await this.tenants.current());
  }

  /** Marca do condomínio, completada com a da empresa. Sem condomínio (null), a da empresa. */
  async forCondominium(condominiumId: string | null | undefined): Promise<ResolvedBrand> {
    if (!condominiumId) return this.forTenant();
    const row = await this.row(condominiumId);
    return resolveBrand(await this.tenants.get(row.tenant_id), row);
  }

  /** Marca do painel para o usuário: quem só acessa um condomínio vê a marca dele; quem acessa vários, a da empresa. */
  async publicFor(user: { tenantId: string; condominiumIds?: string[] | null }): Promise<PublicBranding> {
    const base = this.tenants.publicBranding(await this.tenants.get(user.tenantId));
    if (user.condominiumIds?.length !== 1) return base;
    const [condominiumId] = user.condominiumIds;
    const b = await this.forCondominium(condominiumId);
    const icon = { productName: b.displayName, logoUrl: b.logoUrl, iconUrl: b.iconUrl, primaryColor: b.primaryColor === DEFAULT_PRIMARY ? base.primaryColor : b.primaryColor };
    return { ...base, ...icon, iconVersion: iconVersion(icon), condominiumId, isPlatform: base.isPlatform && b.source === 'tenant' };
  }

  /** Marca sem login (tela de entrada, aplicativo instalado): pela empresa ou endereço e, se informado, pelo condomínio dela. */
  async publicByRef(ref?: string, host?: string, condominiumId?: string): Promise<PublicBranding> {
    const base = await this.tenants.brandingFor(ref, host);
    if (!condominiumId || !isUUID(condominiumId)) return base;
    return runWithTenant(base.tenantId, () => this.publicFor({ tenantId: base.tenantId, condominiumIds: [condominiumId] })).catch((e) => {
      if (e instanceof NotFoundException) return base;
      throw e;
    });
  }

  /** Logo em bytes (PNG ou JPEG). Nunca falha: sem logo utilizável devolve null, e o documento mostra só o nome. */
  async logoImage(brand: Pick<ResolvedBrand, 'logoUrl'>): Promise<LogoImage | null> {
    const url = brand.logoUrl;
    if (!url) return null;
    const hit = this.logos.get(url);
    if (hit && hit.until > Date.now()) return hit.image;
    let image: LogoImage | null = null;
    try {
      image = await loadLogo(url);
    } catch (e) {
      this.logger.warn(`Logo não carregado (${url.slice(0, 80)}): ${e instanceof Error ? e.message : e}`);
    }
    if (this.logos.size >= 200) this.logos.clear();
    this.logos.set(url, { image, until: Date.now() + (image ? 3600_000 : 300_000) });
    return image;
  }

  /** O que está salvo no condomínio (para editar) e o resultado final com os padrões da empresa. */
  async condoSettings(condominiumId: string) {
    const row = await this.row(condominiumId);
    const tenant = await this.tenants.get(row.tenant_id);
    return {
      branding: row.branding ?? {},
      profile: { ...row.profile, document: row.document ?? undefined, address: row.address ?? undefined, city: row.city ?? undefined },
      resolved: resolveBrand(tenant, row),
      /** Só a da empresa: o que vale para os campos vazios. */
      inherited: resolveBrand(tenant),
    };
  }

  async updateCondo(condominiumId: string, dto: UpdateCondoBrandingDto) {
    const row = await this.row(condominiumId);
    const { document, address, city, ...profile } = mergeFields<OrgProfile>(
      { ...row.profile, document: row.document ?? undefined, address: row.address ?? undefined, city: row.city ?? undefined },
      dto.profile,
    );
    await this.db.query(
      `UPDATE condominiums SET branding = $2, profile = $3, document = $4, address = $5, city = $6, updated_at = now() WHERE id = $1`,
      [condominiumId, mergeFields<CondoBranding>(row.branding, dto.branding), profile, document ?? null, address ?? null, city ?? null],
    );
    return this.condoSettings(condominiumId);
  }

  private async row(id: string): Promise<CondoBrandSource & { tenant_id: string }> {
    const [row] = await this.db.query(`SELECT id, tenant_id, name, document, address, city, branding, profile FROM condominiums WHERE id = $1`, [id]);
    if (!row) throw new NotFoundException('Condomínio não encontrado');
    return row;
  }
}

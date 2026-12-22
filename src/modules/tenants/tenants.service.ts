import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { currentActor, currentTenantId, runAsSystem, runWithTenant } from '../../common/tenancy/tenant-context.js';
import { enableTenantRole } from '../../common/tenancy/tenant-db.js';
import { hashPassword } from '../../common/utils/password.js';
import { User } from '../auth/entities/user.entity.js';
import { UserRole } from '../auth/roles.js';
import { iconVersion, mergeFields, OrgProfile } from '../branding/brand.js';
import { CreateTenantDto, UpdateOwnTenantDto, UpdateTenantDto } from './dto/tenant.dto.js';
import { Tenant, TenantBranding } from './tenant.entity.js';

export type LimitKind = 'maxMeters' | 'maxCondominiums' | 'maxUsers';
const LIMIT_TABLE: Record<LimitKind, { table: string; label: string; where?: string }> = {
  maxMeters: { table: 'meters', label: 'medidores' },
  maxCondominiums: { table: 'condominiums', label: 'condomínios' },
  // Morador não ocupa vaga de usuário do painel.
  maxUsers: { table: 'users', label: 'usuários', where: `access_scope <> 'unit'` },
};

/** Remove chaves sem valor (o ValidationPipe cria propriedades undefined). */
function defined<T extends object>(o: T | undefined): Partial<T> {
  return Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Marca pública (sem dados internos), usada no login e nos e-mails. */
export interface PublicBranding {
  tenantId: string;
  slug: string;
  name: string;
  productName: string;
  logoUrl: string | null;
  /** Ícone quadrado do aplicativo; sem ele, usa a logo. */
  iconUrl: string | null;
  /** Versão do ícone do aplicativo (ver iconVersion em branding/brand.ts). */
  iconVersion: string;
  /** Preenchido quando a marca é a de um condomínio (usuário restrito a ele). */
  condominiumId: string | null;
  primaryColor: string | null;
  supportEmail: string | null;
  supportPhone: string | null;
  isPlatform: boolean;
  /** Empresa cliente que escolheu mostrar "powered by SigmaPi". */
  showPoweredBy: boolean;
}

@Injectable()
export class TenantsService implements OnModuleInit {
  private cache = new Map<string, { t: Tenant; until: number }>();
  private platform: Tenant | null = null;

  constructor(
    @InjectRepository(Tenant) private readonly repo: Repository<Tenant>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  async onModuleInit() {
    await enableTenantRole(this.db);
  }

  // ------------------------------------------------------------ consulta
  async platformTenant(): Promise<Tenant> {
    if (this.platform) return this.platform;
    const t = await runAsSystem(() => this.repo.findOne({ where: { isPlatform: true } }));
    if (!t) throw new Error('Empresa da plataforma não encontrada (rode as migrations)');
    this.platform = t;
    return t;
  }

  async get(id: string): Promise<Tenant> {
    const hit = this.cache.get(id);
    if (hit && hit.until > Date.now()) return hit.t;
    const t = await runAsSystem(() => this.repo.findOne({ where: { id } }));
    if (!t) throw new NotFoundException('Empresa não encontrada');
    this.cache.set(id, { t, until: Date.now() + 30_000 });
    return t;
  }

  /** Empresa da operação atual (ou a da plataforma, em processos do sistema). */
  async current(): Promise<Tenant> {
    const id = currentTenantId();
    return id ? this.get(id) : this.platformTenant();
  }

  async findBySlugOrId(ref: string): Promise<Tenant | null> {
    return runAsSystem(() =>
      /^[0-9a-f-]{36}$/i.test(ref) ? this.repo.findOne({ where: { id: ref } }) : this.repo.findOne({ where: { slug: ref.toLowerCase() } }),
    );
  }

  async byHost(host: string): Promise<Tenant | null> {
    const h = host.toLowerCase().split(':')[0];
    if (!h) return null;
    const rows = await runAsSystem(() => this.repo.createQueryBuilder('t').where(':h = ANY(t.domains)', { h }).andWhere('t.active').getMany());
    return rows[0] ?? null;
  }

  /** Marca antes do login: pelo identificador, pelo endereço acessado ou a da plataforma. */
  async brandingFor(ref?: string, host?: string): Promise<PublicBranding> {
    const t = (ref ? await this.findBySlugOrId(String(ref)) : null) ?? (await this.byHost(String(host ?? '').split(',')[0].trim())) ?? (await this.platformTenant());
    return this.publicBranding(t.active ? t : await this.platformTenant());
  }

  publicBranding(t: Tenant): PublicBranding {
    const b: TenantBranding = t.branding ?? {};
    const icon = { productName: b.productName || t.name, logoUrl: b.logoUrl ?? null, iconUrl: b.iconUrl ?? null, primaryColor: b.primaryColor ?? null };
    return {
      ...icon,
      iconVersion: iconVersion(icon),
      condominiumId: null,
      tenantId: t.id,
      slug: t.slug,
      name: t.name,
      supportEmail: b.supportEmail || t.profile?.email || null,
      supportPhone: t.profile?.phone || t.profile?.whatsapp || null,
      isPlatform: t.isPlatform,
      showPoweredBy: !t.isPlatform && !!b.showPoweredBy,
    };
  }

  async isPlatformTenant(id: string | null | undefined) {
    return !!id && (await this.platformTenant()).id === id;
  }

  // ------------------------------------------------------------ a própria empresa
  async updateOwn(dto: UpdateOwnTenantDto) {
    const t = await this.current();
    return this.save(t.id, { name: dto.name, branding: dto.branding ? mergeFields<TenantBranding>(t.branding, dto.branding) : undefined, profile: dto.profile ? mergeFields<OrgProfile>(t.profile, dto.profile) : undefined });
  }

  /** Bloqueia o cadastro quando a empresa atingiu o limite contratado. */
  /** Barra a criação de `adding` registros novos se passar do limite do plano. */
  async assertLimit(kind: LimitKind, adding = 1) {
    if (adding <= 0) return;
    const t = await this.current();
    const max = t.limits?.[kind];
    if (max === undefined || max === null) return;
    const [{ n }] = await this.db.query(`SELECT count(*)::int AS n FROM ${LIMIT_TABLE[kind].table} WHERE ${LIMIT_TABLE[kind].where ?? 'true'}`);
    if (n + adding > max) throw new ForbiddenException(`Limite do plano atingido: ${max} ${LIMIT_TABLE[kind].label}. Fale com o suporte para ampliar.`);
  }

  // ------------------------------------------------------------ plataforma
  async list() {
    return runAsSystem(async () => {
      const [tenants, usage] = await Promise.all([this.repo.find({ order: { isPlatform: 'DESC', name: 'ASC' } }), this.usage()]);
      return tenants.map((t) => ({ ...t, usage: usage.get(t.id) ?? { meters: 0, devices: 0, condominiums: 0, users: 0, readings24h: 0 } }));
    });
  }

  async usageOf(id: string) {
    return (await runAsSystem(() => this.usage(id))).get(id) ?? { meters: 0, devices: 0, condominiums: 0, users: 0, readings24h: 0 };
  }

  private async usage(only?: string) {
    const rows: { tenant_id: string; meters: number; devices: number; condominiums: number; users: number; readings24h: number }[] = await this.db.query(`
      SELECT t.id AS tenant_id,
             (SELECT count(*)::int FROM meters m WHERE m.tenant_id = t.id) AS meters,
             (SELECT count(*)::int FROM devices d WHERE d.tenant_id = t.id) AS devices,
             (SELECT count(*)::int FROM condominiums c WHERE c.tenant_id = t.id) AS condominiums,
             (SELECT count(*)::int FROM users u WHERE u.tenant_id = t.id AND u.access_scope <> 'unit') AS users,
             (SELECT count(*)::int FROM readings r JOIN devices d ON d.id = r.device_id
               WHERE d.tenant_id = t.id AND r.time > now() - interval '24 hours') AS "readings24h"
        FROM tenants t ${only ? 'WHERE t.id = $1' : ''}`, only ? [only] : []);
    return new Map(rows.map((r) => [r.tenant_id, { meters: r.meters, devices: r.devices, condominiums: r.condominiums, users: r.users, readings24h: r.readings24h }]));
  }

  async create(dto: CreateTenantDto) {
    const email = dto.adminEmail.trim().toLowerCase();
    const actor = currentActor();
    return runAsSystem(async () => {
      if (await this.repo.findOne({ where: { slug: dto.slug } })) throw new ConflictException('Já existe uma empresa com esse identificador');
      if (await this.users.findOne({ where: { email } })) throw new ConflictException('Já existe um usuário com esse e-mail');
      await this.assertDomainsFree(dto.domains ?? []);
      const tenant = await this.repo.save(
        this.repo.create({
          name: dto.name,
          slug: dto.slug,
          branding: mergeFields<TenantBranding>({ productName: dto.name }, dto.branding ?? {}),
          domains: dto.domains ?? [],
          limits: dto.limits ?? {},
          notes: dto.notes ?? null,
        }),
      );
      const passwordHash = await hashPassword(dto.adminPassword);
      await runWithTenant(tenant.id, () => this.users.save(this.users.create({ name: dto.adminName, email, role: UserRole.ADMIN, active: true, passwordHash })));
      // Regra padrão: avisa quando um dispositivo sai do próprio padrão de consumo (sensibilidade normal).
      await runWithTenant(tenant.id, () =>
        this.db.query(
          `INSERT INTO alert_rules (name, metric, condition, threshold, severity, auto_resolve, notify, enabled)
           VALUES ('Consumo fora do padrão do dispositivo', 'pattern_score', 'gte', 2, 'warning', true, '{}'::jsonb, true)`,
        ),
      );
      return tenant;
    }, actor);
  }

  async update(id: string, dto: UpdateTenantDto) {
    const t = await this.get(id);
    if (t.isPlatform && dto.active === false) throw new BadRequestException('A empresa da plataforma não pode ser desativada');
    if (dto.domains) await this.assertDomainsFree(dto.domains, id);
    return this.save(id, {
      name: dto.name,
      active: dto.active,
      domains: dto.domains,
      notes: dto.notes,
      limits: dto.limits ? { ...t.limits, ...defined(dto.limits) } : undefined,
      branding: dto.branding ? mergeFields<TenantBranding>(t.branding, dto.branding) : undefined,
      profile: dto.profile ? mergeFields<OrgProfile>(t.profile, dto.profile) : undefined,
    });
  }

  private async assertDomainsFree(domains: string[], exceptId?: string) {
    for (const d of domains) {
      const other = await this.byHost(d);
      if (other && other.id !== exceptId) throw new ConflictException(`O endereço ${d} já é usado por outra empresa`);
    }
  }

  private async save(id: string, patch: Partial<Tenant>) {
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<Tenant>;
    await runAsSystem(() => this.repo.update(id, clean), currentActor());
    this.cache.delete(id);
    if (this.platform?.id === id) this.platform = null;
    return this.get(id);
  }
}

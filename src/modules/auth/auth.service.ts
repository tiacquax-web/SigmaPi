import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'crypto';
import { DataSource, EntityManager, In, Not, Repository } from 'typeorm';
import { AuditActor, currentActor, runAsSystem, runWithTenant } from '../../common/tenancy/tenant-context.js';
import { hashPassword, verifyPassword } from '../../common/utils/password.js';
import { signToken, TokenPayload, verifyToken } from '../../common/utils/token.js';
import { ChangePasswordDto, CreateUserDto, LoginDto, SetupDto, UpdateUserDto } from './dto/auth.dto.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AccessScope, NO_CONDO } from './access.js';
import { UserAccess } from './entities/user-access.entity.js';
import { User } from './entities/user.entity.js';
import { UserRole } from './roles.js';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  accessScope: AccessScope;
  /** Primeiro condomínio de quem tem acesso restrito (compatibilidade; ver access.ts). */
  condominiumId: string | null;
  /** Condomínios liberados; null = todos. */
  condominiumIds: string[] | null;
  /** Unidades em que mora hoje (alcance de morador); null = não se aplica. */
  unitIds: string[] | null;
  /** Mora ou morou em alguma unidade: tem a área do morador, mesmo sendo síndico ou da equipe. */
  resident: boolean;
  /** Empresa do usuário. */
  tenantId: string;
}

@Injectable()
export class AuthService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AuthService.name);
  private readonly secret: string;
  private readonly ttl: number;
  /** Cache curto para não consultar o banco a cada requisição. */
  private readonly cache = new Map<string, { user: SessionUser | null; validFrom: number; until: number }>();

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(UserAccess) private readonly access: Repository<UserAccess>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly tenants: TenantsService,
  ) {
    const auth = config.get<{ jwtSecret?: string; tokenTtlHours: number }>('auth');
    const adminKey = config.get<string>('adminApiKey');
    if (auth?.jwtSecret) this.secret = auth.jwtSecret;
    else if (adminKey) this.secret = createHash('sha256').update(`sigmapi-jwt:${adminKey}`).digest('hex');
    else {
      this.secret = randomBytes(32).toString('hex');
      this.logger.warn('JWT_SECRET não definido: sessões serão perdidas ao reiniciar.');
    }
    this.ttl = Math.round((auth?.tokenTtlHours ?? 12) * 3600);
  }

  /** Cria o primeiro administrador a partir de ADMIN_EMAIL/ADMIN_PASSWORD, se ainda não houver usuários. */
  async onApplicationBootstrap() {
    const email = this.config.get<string>('auth.bootstrapEmail');
    const password = this.config.get<string>('auth.bootstrapPassword');
    if (!email || !password) return;
    try {
      if (!(await this.needsSetup())) return;
      const platform = await this.tenants.platformTenant();
      await runWithTenant(platform.id, () => this.createUser({ name: 'Administrador', email, password, role: UserRole.ADMIN }, false));
      this.logger.log(`Administrador inicial criado: ${email}`);
    } catch (e) {
      this.logger.error(`Não foi possível criar o administrador inicial: ${e}`);
    }
  }

  /** Sistema sem nenhum usuário (em nenhuma empresa). */
  async needsSetup(): Promise<boolean> {
    return (await runAsSystem(() => this.users.count())) === 0;
  }

  /** Primeiro acesso: cria o administrador quando o sistema ainda não tem usuários. */
  async setup(dto: SetupDto) {
    if (!(await this.needsSetup())) throw new ForbiddenException('O sistema já foi configurado');
    const platform = await this.tenants.platformTenant();
    const user = await runWithTenant(platform.id, () => this.createUser({ ...dto, role: UserRole.ADMIN }, false));
    return this.issue(user);
  }

  async login(dto: LoginDto) {
    // O e-mail é único no sistema todo: o login descobre a empresa pelo usuário.
    const user = await runAsSystem(() =>
      this.users.findOne({
        where: { email: dto.email.trim().toLowerCase() },
        select: { id: true, name: true, email: true, role: true, active: true, passwordHash: true, accessScope: true, tenantId: true },
      }),
    );
    if (!user || !user.active || !(await verifyPassword(dto.password, user.passwordHash))) {
      throw new UnauthorizedException('E-mail ou senha inválidos');
    }
    const tenant = await this.tenants.get(user.tenantId);
    if (!tenant.active) throw new UnauthorizedException('O acesso desta empresa está suspenso. Fale com o suporte.');
    await runAsSystem(() => this.users.update(user.id, { lastLoginAt: new Date() }));
    return this.issue(user);
  }

  private async sessionOf(user: Pick<User, 'id' | 'name' | 'email' | 'role' | 'tenantId' | 'accessScope'>): Promise<SessionUser> {
    const stays: { unit_id: string; condominium_id: string; current: boolean }[] = await runAsSystem(() =>
      this.db.query(
        `SELECT r.unit_id, u.condominium_id, (r.ends_at IS NULL OR r.ends_at > now()) AS current
           FROM unit_residents r JOIN units u ON u.id = r.unit_id
          WHERE r.user_id = $1 AND r.tenant_id = $2 AND r.accepted_at IS NOT NULL ORDER BY current DESC, r.starts_at DESC`,
        [user.id, user.tenantId],
      ),
    );
    const restricted = user.accessScope !== AccessScope.COMPANY;
    const unitOnly = user.accessScope === AccessScope.UNIT;
    const home = stays.filter((s) => s.current);
    // Quem já se mudou continua vendo a marca do último condomínio, e nenhuma unidade atual.
    const links = unitOnly
      ? (home.length ? home : stays.slice(0, 1)).map((s) => ({ condominiumId: s.condominium_id }))
      : restricted
        ? await runAsSystem(() => this.access.find({ where: { userId: user.id }, order: { id: 'ASC' } }))
        : [];
    const condominiumIds = restricted ? [...new Set(links.map((l) => l.condominiumId))] : null;
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      accessScope: user.accessScope,
      condominiumIds,
      // Sempre preenchido para quem é restrito: código que só olha este campo nunca libera tudo.
      condominiumId: restricted ? (condominiumIds?.[0] ?? NO_CONDO) : null,
      unitIds: unitOnly ? [...new Set(home.map((s) => s.unit_id))] : null,
      resident: stays.length > 0,
      tenantId: user.tenantId,
    };
  }

  private async issue(user: Pick<User, 'id' | 'name' | 'email' | 'role' | 'tenantId' | 'accessScope'>) {
    const session = await this.sessionOf(user);
    const token = signToken({ sub: user.id, role: user.role, name: user.name }, this.secret, this.ttl);
    return { token, expiresIn: this.ttl, user: session };
  }

  /** Valida o token e confere se o usuário continua ativo. */
  async verify(token: string): Promise<SessionUser | null> {
    const payload: TokenPayload | null = verifyToken(token, this.secret);
    if (!payload) return null;
    const hit = this.cache.get(payload.sub);
    const current = hit && hit.until > Date.now() ? hit : await this.loadSession(payload.sub);
    // Sessão aberta antes da última troca de senha não vale mais (iat é em segundos).
    if ((payload.iat ?? 0) < Math.floor(current.validFrom / 1000)) return null;
    return current.user;
  }

  private async loadSession(id: string) {
    const u = await runAsSystem(() =>
      this.users.findOne({
        where: { id },
        select: { id: true, name: true, email: true, role: true, active: true, accessScope: true, tenantId: true, sessionsValidFrom: true },
      }),
    );
    const entry = { user: u && u.active ? await this.sessionOf(u) : null, validFrom: u?.sessionsValidFrom?.getTime() ?? 0, until: Date.now() + 30_000 };
    this.cache.set(id, entry);
    return entry;
  }

  /** Descarta a sessão em cache: mudança de acesso vale na próxima requisição. */
  forget(userId: string) {
    this.cache.delete(userId);
  }

  /** Conta de morador: só enxerga a área do morador e não conta no limite de usuários da empresa. */
  async createResident(m: EntityManager, d: { name: string; email: string; password: string }) {
    return m.save(m.create(User, { name: d.name, email: d.email, role: UserRole.VIEWER, active: true, accessScope: AccessScope.UNIT, passwordHash: await hashPassword(d.password) }));
  }

  // ---- Gestão de usuários ----
  /** Quem é só morador fica na aba Moradores do condomínio. */
  async listUsers() {
    const list = await this.users.find({ where: { accessScope: Not(AccessScope.UNIT) }, order: { name: 'ASC' } });
    const links = await this.access.find();
    return list.map((u) => ({ ...u, condominiumIds: u.accessScope === AccessScope.COMPANY ? null : [...new Set(links.filter((l) => l.userId === u.id).map((l) => l.condominiumId))] }));
  }

  /** Condomínios pedidos no cadastro: undefined = não mexer; null = empresa inteira. */
  private wantedCondos(dto: { condominiumIds?: string[] | null; condominiumId?: string | null }): string[] | null | undefined {
    if (dto.condominiumIds !== undefined) return dto.condominiumIds && [...new Set(dto.condominiumIds)];
    if (dto.condominiumId !== undefined) return dto.condominiumId ? [dto.condominiumId] : null;
    return undefined;
  }

  /** Nomes dos condomínios, conferindo que todos são da empresa atual (a FK sozinha não confere). */
  private async condoNames(ids: string[]): Promise<Map<string, string>> {
    const rows: { id: string; name: string }[] = ids.length ? await this.db.query(`SELECT id, name FROM condominiums WHERE id = ANY($1::uuid[]) ORDER BY name`, [ids]) : [];
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async assertCondos(ids: string[] | null | undefined) {
    if (ids && (await this.condoNames(ids)).size !== ids.length) throw new BadRequestException('Condomínio não encontrado');
  }

  /** Grava o alcance do usuário e registra a mudança com os nomes dos condomínios. */
  private async saveAccess(user: User, ids: string[] | null) {
    const before = user.accessScope === AccessScope.COMPANY ? null : (await this.access.find({ where: { userId: user.id } })).map((l) => l.condominiumId);
    const same = before === null || ids === null ? before === ids : before.length === ids.length && ids.every((x) => before.includes(x));
    const scope = ids ? AccessScope.CONDOMINIUMS : AccessScope.COMPANY;
    if (same && user.accessScope === scope) return;
    const names = await this.condoNames([...new Set([...(before ?? []), ...(ids ?? [])])]);
    await this.db.transaction(async (m) => {
      const keep = new Set(ids ?? []);
      const gone = (before ?? []).filter((x) => !keep.has(x));
      if (gone.length) await m.delete(UserAccess, { userId: user.id, condominiumId: In(gone) });
      const added = (ids ?? []).filter((x) => !before?.includes(x));
      if (added.length) await m.insert(UserAccess, added.map((condominiumId) => ({ userId: user.id, condominiumId, unitId: null })));
      await m.update(User, user.id, { accessScope: scope });
    });
    user.accessScope = scope;
    const text = (l: string[] | null) => (l === null ? 'Empresa inteira' : l.map((x) => names.get(x) ?? 'condomínio excluído').sort().join(', ') || 'Nenhum condomínio');
    await this.audit.record({ action: 'update', entity: 'user', entityId: user.id, entityName: user.name, changes: [{ field: 'condominium_ids', from: text(before), to: text(ids) }] });
  }

  private assertRoleFits(role: UserRole, ids: string[] | null) {
    if (ids && role === UserRole.ADMIN) {
      throw new BadRequestException('Administrador tem acesso à empresa inteira. Para limitar os condomínios, escolha outro perfil.');
    }
  }

  /** Cria o usuário na empresa atual. */
  async createUser(dto: CreateUserDto, checkLimit = true) {
    const email = dto.email.trim().toLowerCase();
    const condos = this.wantedCondos(dto) ?? null;
    this.assertRoleFits(dto.role ?? UserRole.VIEWER, condos);
    // Morador que virou síndico (ou entrou na equipe): a mesma conta ganha o acesso ao painel.
    const resident = await this.users.findOne({ where: { email, accessScope: AccessScope.UNIT } });
    if (!resident) await this.assertEmailFree(email);
    await this.assertCondos(condos);
    if (checkLimit) await this.tenants.assertLimit('maxUsers');
    if (resident) return { ...(await this.updateUser(resident.id, { ...dto, role: dto.role ?? UserRole.VIEWER, condominiumIds: condos, condominiumId: undefined })), condominiumIds: condos } as User & { condominiumIds: string[] | null };
    const saved = await this.users.save(
      this.users.create({
        name: dto.name,
        email,
        role: dto.role ?? UserRole.VIEWER,
        active: dto.active ?? true,
        // Já nasce restrito: se algo falhar no meio, o usuário não fica com acesso a tudo.
        accessScope: condos ? AccessScope.CONDOMINIUMS : AccessScope.COMPANY,
        passwordHash: await hashPassword(dto.password),
      }),
    );
    if (condos) await this.saveAccess(saved, condos);
    const { passwordHash: _omit, sessionsValidFrom: _s, ...safe } = saved;
    return { ...safe, condominiumIds: condos } as User & { condominiumIds: string[] | null };
  }

  async updateUser(id: string, dto: UpdateUserDto, actorId?: string) {
    const user = await this.users.findOne({ where: { id } });
    if (!user) throw new NotFoundException('Usuário não encontrado');
    const condos = this.wantedCondos(dto);
    if (actorId === id && (dto.active === false || (dto.role && dto.role !== UserRole.ADMIN) || condos)) {
      throw new BadRequestException('Você não pode remover o seu próprio acesso de administrador');
    }
    const restricted = condos === undefined ? user.accessScope !== AccessScope.COMPANY : !!condos;
    if (dto.role || condos) this.assertRoleFits(dto.role ?? user.role, restricted ? (condos ?? []) : null);
    await this.assertCondos(condos);
    const { password, condominiumId: _c, condominiumIds: _cs, ...rest } = dto;
    if (rest.email) {
      rest.email = rest.email.trim().toLowerCase();
      if (rest.email !== user.email) await this.assertEmailFree(rest.email);
    }
    Object.assign(user, Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)));
    if (password) {
      user.passwordHash = await hashPassword(password);
      // Quem estava usando a senha antiga precisa entrar de novo (menos a própria pessoa).
      if (actorId !== id) user.sessionsValidFrom = new Date();
    }
    // Perde acesso antes de ganhar perfil: nunca passa por um estado com mais acesso que o pedido.
    if (condos) await this.saveAccess(user, condos);
    await this.users.save(user);
    if (condos === null) await this.saveAccess(user, null);
    this.cache.delete(id);
    const { passwordHash: _omit, sessionsValidFrom: _s, ...safe } = user;
    return safe;
  }

  private async assertEmailFree(email: string) {
    if (await runAsSystem(() => this.users.findOne({ where: { email } }))) throw new ConflictException('E-mail já cadastrado');
  }

  async removeUser(id: string, actorId?: string) {
    if (actorId === id) throw new BadRequestException('Você não pode excluir o seu próprio usuário');
    const [home] = await this.db.query(`SELECT 1 FROM unit_residents WHERE user_id = $1 AND accepted_at IS NOT NULL LIMIT 1`, [id]);
    if (home) {
      // Também é morador: perde o painel e continua com a área do morador.
      await this.access.delete({ userId: id });
      await this.users.update(id, { accessScope: AccessScope.UNIT, role: UserRole.VIEWER });
    } else await this.users.delete(id);
    this.cache.delete(id);
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    // O próprio usuário (mesmo quando a equipe da plataforma está dentro de outra empresa).
    const user = await runAsSystem(() => this.users.findOne({ where: { id: userId }, select: { id: true, passwordHash: true } }));
    if (!user || !(await verifyPassword(dto.currentPassword, user.passwordHash))) {
      throw new BadRequestException('Senha atual incorreta');
    }
    await this.setPassword(userId, dto.newPassword, currentActor());
    // As outras sessões caem; esta continua com um token novo.
    const fresh = await runAsSystem(() => this.users.findOneOrFail({ where: { id: userId } }));
    return { ok: true, token: (await this.issue(fresh)).token };
  }

  /** Troca a senha e encerra as sessões abertas com a anterior. */
  async setPassword(userId: string, password: string, actor?: AuditActor) {
    const passwordHash = await hashPassword(password);
    await runAsSystem(() => this.users.update(userId, { passwordHash, sessionsValidFrom: new Date() }), actor);
    this.cache.delete(userId);
  }
}

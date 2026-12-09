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
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import { runAsSystem, runWithTenant } from '../../common/tenancy/tenant-context.js';
import { hashPassword, verifyPassword } from '../../common/utils/password.js';
import { signToken, TokenPayload, verifyToken } from '../../common/utils/token.js';
import { ChangePasswordDto, CreateUserDto, LoginDto, SetupDto, UpdateUserDto } from './dto/auth.dto.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { User } from './entities/user.entity.js';
import { UserRole } from './roles.js';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  /** Preenchido para usuários restritos a um condomínio. */
  condominiumId?: string | null;
  /** Empresa do usuário. */
  tenantId: string;
}

@Injectable()
export class AuthService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AuthService.name);
  private readonly secret: string;
  private readonly ttl: number;
  /** Cache curto para não consultar o banco a cada requisição. */
  private readonly cache = new Map<string, { user: SessionUser | null; until: number }>();

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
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
        select: { id: true, name: true, email: true, role: true, active: true, passwordHash: true, condominiumId: true, tenantId: true },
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

  private issue(user: Pick<User, 'id' | 'name' | 'email' | 'role' | 'tenantId'> & { condominiumId?: string | null }) {
    const session: SessionUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      condominiumId: user.condominiumId ?? null,
      tenantId: user.tenantId,
    };
    const token = signToken({ sub: user.id, role: user.role, name: user.name }, this.secret, this.ttl);
    return { token, expiresIn: this.ttl, user: session };
  }

  /** Valida o token e confere se o usuário continua ativo. */
  async verify(token: string): Promise<SessionUser | null> {
    const payload: TokenPayload | null = verifyToken(token, this.secret);
    if (!payload) return null;
    const hit = this.cache.get(payload.sub);
    if (hit && hit.until > Date.now()) return hit.user;
    const u = await runAsSystem(() => this.users.findOne({ where: { id: payload.sub } }));
    const user = u && u.active ? { id: u.id, name: u.name, email: u.email, role: u.role, condominiumId: u.condominiumId, tenantId: u.tenantId } : null;
    this.cache.set(payload.sub, { user, until: Date.now() + 30_000 });
    return user;
  }

  // ---- Gestão de usuários ----
  listUsers() {
    return this.users.find({ order: { name: 'ASC' } });
  }

  /** Cria o usuário na empresa atual. */
  async createUser(dto: CreateUserDto, checkLimit = true) {
    const email = dto.email.trim().toLowerCase();
    await this.assertEmailFree(email);
    if (checkLimit) await this.tenants.assertLimit('maxUsers');
    const saved = await this.users.save(
      this.users.create({
        name: dto.name,
        email,
        role: dto.role ?? UserRole.VIEWER,
        active: dto.active ?? true,
        condominiumId: dto.condominiumId ?? null,
        passwordHash: await hashPassword(dto.password),
      }),
    );
    const { passwordHash: _omit, ...safe } = saved;
    return safe as User;
  }

  async updateUser(id: string, dto: UpdateUserDto, actorId?: string) {
    const user = await this.users.findOne({ where: { id } });
    if (!user) throw new NotFoundException('Usuário não encontrado');
    if (actorId === id && (dto.active === false || (dto.role && dto.role !== UserRole.ADMIN) || dto.condominiumId)) {
      throw new BadRequestException('Você não pode remover o seu próprio acesso de administrador');
    }
    const { password, ...rest } = dto;
    if (rest.email) {
      rest.email = rest.email.trim().toLowerCase();
      if (rest.email !== user.email) await this.assertEmailFree(rest.email);
    }
    Object.assign(user, rest);
    if (password) user.passwordHash = await hashPassword(password);
    await this.users.save(user);
    this.cache.delete(id);
    const { passwordHash: _omit, ...safe } = user;
    return safe;
  }

  private async assertEmailFree(email: string) {
    if (await runAsSystem(() => this.users.findOne({ where: { email } }))) throw new ConflictException('E-mail já cadastrado');
  }

  async removeUser(id: string, actorId?: string) {
    if (actorId === id) throw new BadRequestException('Você não pode excluir o seu próprio usuário');
    await this.users.delete(id);
    this.cache.delete(id);
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    // O próprio usuário (mesmo quando a equipe da plataforma está dentro de outra empresa).
    const user = await runAsSystem(() => this.users.findOne({ where: { id: userId }, select: { id: true, passwordHash: true } }));
    if (!user || !(await verifyPassword(dto.currentPassword, user.passwordHash))) {
      throw new BadRequestException('Senha atual incorreta');
    }
    const passwordHash = await hashPassword(dto.newPassword);
    await runAsSystem(() => this.users.update(userId, { passwordHash }));
    return { ok: true };
  }
}

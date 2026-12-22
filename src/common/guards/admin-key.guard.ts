import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'crypto';
import { AuthService } from '../../modules/auth/auth.service.js';
import { AccessScope } from '../../modules/auth/access.js';
import { ACCESS_SCOPE_KEY, MIN_ROLE_KEY, roleAtLeast, UserRole } from '../../modules/auth/roles.js';
import { Tenant } from '../../modules/tenants/tenant.entity.js';
import { TenantsService } from '../../modules/tenants/tenants.service.js';
import { clientIp } from '../utils/client-ip.js';
import { setRequestActor, setRequestTenant } from '../tenancy/tenant-context.js';

export const PLATFORM_ONLY_KEY = 'sigmapi:platform-only';

/** Rota exclusiva da equipe da plataforma (gestão das empresas clientes). */
export const PlatformOnly = () => SetMetadata(PLATFORM_ONLY_KEY, true);

/** Nome com que a equipe da plataforma aparece dentro de uma empresa cliente. */
export const SUPPORT_NAME = 'Suporte';

/** Cabeçalho com que a equipe da plataforma entra numa empresa cliente (id ou identificador). */
export const TENANT_HEADER = 'x-tenant';

/**
 * Protege as rotas de gestão (/api/admin/*). Aceita:
 *  - `x-admin-key: <ADMIN_API_KEY>` (automação, acesso total; empresa da plataforma
 *    ou a indicada em `x-tenant`);
 *  - `Authorization: Bearer <token>` de um usuário do painel, conforme o perfil.
 * Sem @MinRole, leitura (GET) vale para qualquer perfil e escrita exige administrador.
 * Depois de identificar quem chamou, fixa a empresa da requisição: todas as consultas
 * passam a enxergar só os dados dela.
 */
@Injectable()
export class AdminKeyGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly auth: AuthService,
    private readonly tenants: TenantsService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const platformOnly = this.reflector.getAllAndOverride<boolean>(PLATFORM_ONLY_KEY, [context.getHandler(), context.getClass()]);
    const provided = String(req.headers['x-admin-key'] ?? '');
    if (provided) {
      const expected = this.config.get<string>('adminApiKey') ?? '';
      const a = Buffer.from(provided);
      const b = Buffer.from(expected);
      if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) {
        throw new UnauthorizedException('Chave de administração inválida');
      }
      const platform = await this.tenants.platformTenant();
      const tenant = (await this.actingTenant(req)) ?? platform;
      const support = tenant.id !== platform.id;
      req.user = { id: null, name: support ? SUPPORT_NAME : 'admin-key', role: UserRole.ADMIN, accessScope: AccessScope.COMPANY, tenantId: tenant.id, homeTenantId: platform.id, isPlatformAdmin: true };
      setRequestTenant(tenant.id);
      setRequestActor(support ? { id: null, name: SUPPORT_NAME, support } : { id: null, name: 'Automação (chave de administração)', ip: clientIp(req) });
      return true;
    }

    const header = String(req.headers['authorization'] ?? '');
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) throw new UnauthorizedException('Faça login para continuar');
    const user = await this.auth.verify(token);
    if (!user) throw new UnauthorizedException('Sessão expirada. Entre novamente.');
    const home = await this.tenants.get(user.tenantId);
    if (!home.active) throw new UnauthorizedException('O acesso desta empresa está suspenso. Fale com o suporte.');
    const isPlatformAdmin = home.isPlatform && user.role === UserRole.ADMIN && user.accessScope === AccessScope.COMPANY;

    // A equipe da plataforma pode entrar numa empresa cliente para dar suporte.
    const acting = isPlatformAdmin ? await this.actingTenant(req) : null;
    const tenant = acting ?? home;
    // Dentro de uma empresa cliente a equipe da plataforma aparece como "Suporte": o nome fica gravado
    // em alertas, trocas, leituras e no registro de alterações, que a empresa vê.
    const support = tenant.id !== home.id;
    req.user = { ...user, ...(support ? { name: SUPPORT_NAME } : {}), tenantId: tenant.id, homeTenantId: home.id, isPlatformAdmin };
    setRequestTenant(tenant.id);
    setRequestActor(support ? { id: user.id, name: SUPPORT_NAME, support } : { id: user.id, name: user.name, email: user.email, ip: clientIp(req) });

    if (platformOnly && !isPlatformAdmin) throw new ForbiddenException('Área exclusiva da administração da plataforma');
    const required =
      this.reflector.getAllAndOverride<UserRole>(MIN_ROLE_KEY, [context.getHandler(), context.getClass()]) ??
      (req.method === 'GET' ? UserRole.VIEWER : UserRole.ADMIN);
    if (!roleAtLeast(user.role, required)) throw new ForbiddenException('Seu perfil não tem permissão para esta ação');
    if (user.accessScope !== AccessScope.COMPANY) {
      const scopes = this.reflector.getAllAndOverride<AccessScope[]>(ACCESS_SCOPE_KEY, [context.getHandler(), context.getClass()]);
      if (!scopes?.includes(user.accessScope)) {
        throw new ForbiddenException(user.accessScope === AccessScope.UNIT ? 'Seu acesso é restrito à sua unidade' : 'Seu acesso é restrito aos seus condomínios');
      }
    }
    return true;
  }

  private async actingTenant(req: { headers: Record<string, unknown> }): Promise<Tenant | null> {
    const ref = String(req.headers[TENANT_HEADER] ?? '').trim();
    if (!ref) return null;
    const t = await this.tenants.findBySlugOrId(ref);
    if (!t) throw new ForbiddenException('Empresa não encontrada');
    return t;
  }
}

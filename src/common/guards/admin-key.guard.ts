import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'crypto';
import { AuthService } from '../../modules/auth/auth.service.js';
import { CONDO_SCOPE_KEY, MIN_ROLE_KEY, roleAtLeast, UserRole } from '../../modules/auth/roles.js';

/**
 * Protege as rotas de gestão (/api/admin/*). Aceita:
 *  - `x-admin-key: <ADMIN_API_KEY>` (automação, acesso total);
 *  - `Authorization: Bearer <token>` de um usuário do painel, conforme o perfil.
 * Sem @MinRole, leitura (GET) vale para qualquer perfil e escrita exige administrador.
 */
@Injectable()
export class AdminKeyGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const provided = String(req.headers['x-admin-key'] ?? '');
    if (provided) {
      const expected = this.config.get<string>('adminApiKey') ?? '';
      const a = Buffer.from(provided);
      const b = Buffer.from(expected);
      if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) {
        throw new UnauthorizedException('Chave de administração inválida');
      }
      req.user = { id: null, name: 'admin-key', role: UserRole.ADMIN };
      return true;
    }

    const header = String(req.headers['authorization'] ?? '');
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) throw new UnauthorizedException('Faça login para continuar');
    const user = await this.auth.verify(token);
    if (!user) throw new UnauthorizedException('Sessão expirada. Entre novamente.');
    req.user = user;

    const required =
      this.reflector.getAllAndOverride<UserRole>(MIN_ROLE_KEY, [context.getHandler(), context.getClass()]) ??
      (req.method === 'GET' ? UserRole.VIEWER : UserRole.ADMIN);
    if (!roleAtLeast(user.role, required)) throw new ForbiddenException('Seu perfil não tem permissão para esta ação');
    if (user.condominiumId) {
      const scoped = this.reflector.getAllAndOverride<boolean>(CONDO_SCOPE_KEY, [context.getHandler(), context.getClass()]);
      if (!scoped) throw new ForbiddenException('Seu acesso é restrito ao seu condomínio');
    }
    return true;
  }
}

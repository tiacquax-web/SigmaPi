import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';

/**
 * Protege as rotas de gestão (/api/admin/*). Usa a chave ADMIN_API_KEY enviada
 * no cabeçalho `x-admin-key`. Pensado para ser trocado por login de usuários (JWT/SSO).
 */
@Injectable()
export class AdminKeyGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.get<string>('adminApiKey') ?? '';
    const req = context.switchToHttp().getRequest();
    const provided = String(req.headers['x-admin-key'] ?? '');
    if (!expected || !provided) throw new UnauthorizedException('Chave de administração ausente');
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedException('Chave de administração inválida');
    }
    return true;
  }
}

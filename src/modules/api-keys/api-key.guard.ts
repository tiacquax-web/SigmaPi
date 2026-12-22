import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SCOPES_KEY } from '../../common/decorators/scopes.decorator.js';
import { setRequestActor, setRequestTenant } from '../../common/tenancy/tenant-context.js';
import { clientIp } from '../../common/utils/client-ip.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { ApiKeysService } from './api-keys.service.js';

/**
 * Autentica sistemas externos pela chave enviada em `x-api-key`
 * (ou `Authorization: Bearer <chave>`) e confere os escopos da rota.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly apiKeys: ApiKeysService,
    private readonly reflector: Reflector,
    private readonly tenants: TenantsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const auth = String(req.headers['authorization'] ?? '');
    const key = String(req.headers['x-api-key'] ?? (auth.startsWith('Bearer ') ? auth.slice(7) : ''));
    const apiKey = await this.apiKeys.validate(key);
    if (!apiKey) throw new UnauthorizedException('Chave de API inválida');
    const tenant = await this.tenants.get(apiKey.tenantId);
    if (!tenant.active) throw new ForbiddenException('Empresa desativada');
    setRequestTenant(apiKey.tenantId);
    setRequestActor({ id: null, name: `Chave de API: ${apiKey.name}`, ip: clientIp(req) });

    const required =
      this.reflector.getAllAndOverride<string[]>(SCOPES_KEY, [context.getHandler(), context.getClass()]) ?? [];
    const missing = required.filter((s) => !apiKey.scopes.includes(s));
    if (missing.length) throw new ForbiddenException(`Escopo ausente: ${missing.join(', ')}`);

    req.apiKey = { id: apiKey.id, name: apiKey.name, scopes: apiKey.scopes };
    return true;
  }
}

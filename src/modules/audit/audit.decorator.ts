import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { mergeMap, Observable } from 'rxjs';
import { AuditService } from './audit.service.js';

export const AUDIT_KEY = 'sigmapi:audit';

type AuditReq = { params: Record<string, string>; body?: Record<string, unknown> };

export interface AuditOptions {
  /** Tipo do registro: condominium, alert, connection, metam... */
  entity: string;
  /** Parâmetro da rota com o id (padrão: id). */
  param?: string;
  /** O parâmetro é o id do condomínio: aparece também no histórico dele. */
  condominium?: boolean;
  /** Complemento do texto, a partir do pedido e da resposta (ex.: quantidade). */
  detail?: (req: AuditReq, result: unknown) => string | null | undefined;
}

/**
 * Registra a ação no histórico de alterações quando a rota termina bem. Use em ações que não são
 * cadastro (enviar, sincronizar, comandar); criar, editar e excluir já são registrados pelo banco.
 */
export const Audit = (label: string, options: AuditOptions) => SetMetadata(AUDIT_KEY, { label, ...options });

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const o = this.reflector.get<(AuditOptions & { label: string }) | undefined>(AUDIT_KEY, ctx.getHandler());
    if (!o) return next.handle();
    const req = ctx.switchToHttp().getRequest<AuditReq>();
    return next.handle().pipe(
      mergeMap(async (result) => {
        const id = req.params[o.param ?? 'id'] ?? null;
        let extra: string | null | undefined;
        try {
          extra = o.detail?.(req, result);
        } catch {
          /* o complemento é opcional */
        }
        await this.audit.record({
          action: 'action',
          entity: o.entity,
          entityId: id,
          condominiumId: o.condominium ? id : null,
          label: extra ? `${o.label}: ${extra}` : o.label,
        });
        return result;
      }),
    );
  }
}

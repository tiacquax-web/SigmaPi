import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface ApiKeyContext {
  id: string;
  name: string;
  scopes: string[];
}

/** Injeta a chave de API autenticada na rota. */
export const CurrentApiKey = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): ApiKeyContext | undefined =>
    ctx.switchToHttp().getRequest().apiKey,
);

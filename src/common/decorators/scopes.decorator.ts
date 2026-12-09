import { SetMetadata } from '@nestjs/common';
import { ApiScope } from '../enums.js';

export const SCOPES_KEY = 'sigmapi:scopes';

/** Escopos exigidos da chave de API para acessar a rota. */
export const RequireScopes = (...scopes: ApiScope[]) => SetMetadata(SCOPES_KEY, scopes);

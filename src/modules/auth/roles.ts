import { SetMetadata } from '@nestjs/common';
import { AccessScope } from './access.js';

/** Perfis de usuário do painel, do menor para o maior acesso. */
export enum UserRole {
  /** Leiturista: só a tela de leitura em campo (rotas com @MinRole(READER)). */
  READER = 'reader',
  VIEWER = 'viewer',
  OPERATOR = 'operator',
  ADMIN = 'admin',
}

const RANK: Record<string, number> = { reader: 0, viewer: 1, operator: 2, admin: 3 };

export function roleAtLeast(role: string, required: UserRole): boolean {
  return (RANK[role] ?? -1) >= RANK[required];
}

export const MIN_ROLE_KEY = 'sigmapi:min-role';

/**
 * Perfil mínimo exigido na rota. Sem o decorator: leitura (GET) para qualquer
 * usuário logado e escrita só para administradores.
 */
export const MinRole = (role: UserRole) => SetMetadata(MIN_ROLE_KEY, role);

export const ACCESS_SCOPE_KEY = 'sigmapi:access-scope';

/**
 * Rota liberada para quem só acessa alguns condomínios (síndico, administradora).
 * O próprio handler confere se o recurso é de um condomínio do usuário (ver access.ts).
 */
export const CondoScoped = () => SetMetadata(ACCESS_SCOPE_KEY, [AccessScope.CONDOMINIUMS]);

/** Rota liberada também para o morador; o handler confere a unidade com assertUnitAccess. */
export const UnitScoped = () => SetMetadata(ACCESS_SCOPE_KEY, [AccessScope.CONDOMINIUMS, AccessScope.UNIT]);

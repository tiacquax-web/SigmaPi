import { SetMetadata } from '@nestjs/common';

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

export const CONDO_SCOPE_KEY = 'sigmapi:condo-scope';

/**
 * Rota liberada para usuários restritos a um condomínio (síndico, administradora).
 * O próprio handler confere se o recurso é do condomínio do usuário.
 */
export const CondoScoped = () => SetMetadata(CONDO_SCOPE_KEY, true);

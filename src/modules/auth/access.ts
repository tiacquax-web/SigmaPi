import { ForbiddenException } from '@nestjs/common';

/**
 * Alcance do usuário, separado do perfil (o perfil diz o que ele pode fazer; o alcance, onde):
 * - company: a empresa inteira;
 * - condominiums: só os condomínios escolhidos (síndico = um, administradora = vários);
 * - unit: só as próprias unidades (morador). Só entra em rotas marcadas com @UnitScoped().
 */
export enum AccessScope {
  COMPANY = 'company',
  CONDOMINIUMS = 'condominiums',
  UNIT = 'unit',
}

/** Id que não pertence a nenhum condomínio: usuário restrito sem vínculo não enxerga nada. */
export const NO_CONDO = '00000000-0000-0000-0000-000000000000';

/** Quem fez a requisição, do ponto de vista do acesso. Ausente = rotina interna ou chave de API (sem restrição). */
export interface AccessActor {
  accessScope?: AccessScope;
  /**
   * Primeiro condomínio de quem tem acesso restrito, mantido para telas e integrações antigas.
   * Não use para conferir acesso: use assertCondoAccess/scopeCondos.
   */
  condominiumId?: string | null;
  /** Condomínios liberados. null = todos. */
  condominiumIds?: string[] | null;
  /** Unidades liberadas (morador). null = todas as dos condomínios liberados. */
  unitIds?: string[] | null;
}

export function isRestricted(actor: AccessActor | null | undefined): boolean {
  return allowedCondos(actor) !== null;
}

/** Condomínios que o usuário enxerga por inteiro; null = todos. */
export function allowedCondos(actor: AccessActor | null | undefined): string[] | null {
  if (!actor) return null;
  // Morador não enxerga dados de condomínio: as rotas dele filtram por unitIds.
  if (actor.accessScope === AccessScope.UNIT || actor.unitIds) return [];
  if (actor.condominiumIds) return actor.condominiumIds;
  if (actor.condominiumId) return [actor.condominiumId];
  // Alcance restrito sem lista carregada: não libera nada.
  return actor.accessScope && actor.accessScope !== AccessScope.COMPANY ? [] : null;
}

/** Confere o acesso aos dados do condomínio inteiro (morador não tem). */
export function assertCondoAccess(actor: AccessActor | null | undefined, condominiumId: string) {
  const allowed = allowedCondos(actor);
  if (allowed && !allowed.includes(condominiumId)) {
    throw new ForbiddenException('Seu acesso não inclui este condomínio');
  }
}

/** Confere o acesso a uma unidade: pelo condomínio ou, para o morador, pela própria unidade. */
export function assertUnitAccess(actor: AccessActor | null | undefined, unit: { id: string; condominiumId: string }) {
  if (actor?.accessScope === AccessScope.UNIT || actor?.unitIds) {
    if (!actor.unitIds?.includes(unit.id)) throw new ForbiddenException('Seu acesso não inclui esta unidade');
    return;
  }
  assertCondoAccess(actor, unit.condominiumId);
}

/**
 * Condomínios de uma consulta: o pedido no filtro (conferido) ou todos os que o usuário enxerga.
 * null = sem filtro.
 */
export function scopeCondos(actor: AccessActor | null | undefined, requested?: string | null): string[] | null {
  if (requested) {
    assertCondoAccess(actor, requested);
    return [requested];
  }
  return allowedCondos(actor);
}

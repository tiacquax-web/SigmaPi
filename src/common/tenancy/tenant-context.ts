import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';

/**
 * Empresa (tenant) da operação em andamento.
 * - Requisição HTTP: começa sem empresa (não enxerga nada) até o guard identificar quem chamou.
 * - Tarefas em segundo plano (sem contexto): modo sistema, enxerga todas as empresas; para gravar
 *   dados, rodam empresa por empresa com runWithTenant.
 * O banco aplica o isolamento (row-level security) a partir deste valor; ver tenant-db.ts.
 */
export interface TenantStore {
  tenantId: string | null;
  system: boolean;
  /** Quem está agindo, para o registro de alterações. Ausente em rotinas automáticas. */
  actor?: AuditActor;
}

export interface AuditActor {
  id: string | null;
  name: string;
  email?: string | null;
  /** Equipe da plataforma dentro da empresa cliente. */
  support?: boolean;
  ip?: string | null;
  /** Agrupa tudo o que uma mesma requisição alterou. */
  requestId: string;
}

const als = new AsyncLocalStorage<TenantStore>();

/** UUID que não pertence a nenhuma empresa: requisição ainda não identificada não vê dados. */
export const NO_TENANT = '00000000-0000-0000-0000-000000000000';

export function tenantStore(): TenantStore | undefined {
  return als.getStore();
}

export function currentTenantId(): string | null {
  return als.getStore()?.tenantId ?? null;
}

/** Valor de app.tenant_id para a conexão: '' = sistema (sem filtro). */
export function tenantSetting(): string {
  const s = als.getStore();
  if (!s || s.system) return s?.tenantId ?? '';
  return s.tenantId ?? NO_TENANT;
}

/**
 * Sem `actor`, o que for gravado conta como rotina automática e não entra no registro de alterações
 * (coletas e avaliações disparadas por uma requisição não são alterações da pessoa). Para manter
 * a autoria, passe currentActor().
 */
export function runWithTenant<T>(tenantId: string, fn: () => T, actor?: AuditActor): T {
  return als.run({ tenantId, system: false, actor }, fn);
}

export function runAsSystem<T>(fn: () => T, actor?: AuditActor): T {
  return als.run({ tenantId: null, system: true, actor }, fn);
}

export function currentActor(): AuditActor | undefined {
  return als.getStore()?.actor;
}

/** Valor de app.actor para a conexão: JSON em hexadecimal ('' = rotina automática). */
export function actorSetting(): string {
  const a = als.getStore()?.actor;
  return a ? Buffer.from(JSON.stringify(a), 'utf8').toString('hex') : '';
}

/** Usado pelos guards, junto com setRequestTenant. */
export function setRequestActor(actor: Omit<AuditActor, 'requestId'>) {
  const s = als.getStore();
  if (s && !s.system) s.actor = { ...actor, requestId: randomUUID() };
}

/** Início de cada requisição HTTP (middleware). */
export function runRequest<T>(fn: () => T): T {
  return als.run({ tenantId: null, system: false }, fn);
}

/** Usado pelos guards depois de identificar o usuário, a chave de API ou a conexão. */
export function setRequestTenant(tenantId: string) {
  const s = als.getStore();
  // Sem contexto a requisição rodaria como sistema (vendo tudo): melhor falhar.
  if (!s || s.system) throw new Error('Contexto de empresa ausente na requisição');
  s.tenantId = tenantId;
}

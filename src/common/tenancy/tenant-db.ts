import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner.js';
import { actorSetting, runAsSystem, runWithTenant, tenantSetting } from './tenant-context.js';

/** Papel sem privilégios de superusuário: com ele o Postgres aplica as políticas de isolamento. */
export const TENANT_ROLE = 'sigmapi_tenant';

let roleReady = false;
const logger = new Logger('Tenancy');

type PgClient = { query: (sql: string, params?: unknown[]) => Promise<unknown> };

/**
 * Cada vez que o TypeORM pega uma conexão do pool, informa a empresa da operação
 * (app.tenant_id), quem está agindo (app.actor, para o registro de alterações) e assume o papel sigmapi_tenant. Assim nenhuma consulta, nem as SQL
 * escritas à mão, enxerga dados de outra empresa.
 */
export function installTenantHook() {
  const proto = PostgresQueryRunner.prototype as unknown as { connect: () => Promise<PgClient>; __tenantHook?: boolean; databaseConnection?: PgClient };
  if (proto.__tenantHook) return;
  const original = proto.connect;
  proto.connect = async function (this: { databaseConnection?: PgClient }) {
    const had = !!this.databaseConnection;
    const client = await original.call(this);
    if (!had) {
      const role = roleReady ? `SET ROLE ${TENANT_ROLE}; ` : '';
      const tenant = tenantSetting().replace(/[^0-9a-f-]/gi, '');
      await client.query(`${role}SELECT set_config('app.tenant_id', '${tenant}', false), set_config('app.actor', '${actorSetting()}', false)`);
    }
    return client;
  };
  proto.__tenantHook = true;
}

/** Chamado depois das migrations: liga o papel restrito se ele existir. */
export async function enableTenantRole(db: DataSource) {
  const rows: { ok: boolean }[] = await db.query(`SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS ok`, [TENANT_ROLE]);
  roleReady = !!rows[0]?.ok;
  if (roleReady) logger.log('Isolamento entre empresas ativo (row-level security)');
  else logger.warn(`Papel ${TENANT_ROLE} não encontrado: isolamento por empresa desligado`);
}

export function tenantRoleReady() {
  return roleReady;
}

/**
 * Rotinas em segundo plano: executa `fn` uma vez para cada empresa ativa, já no contexto
 * dela (consultas filtradas, gravações marcadas e eventos com a empresa certa).
 */
export async function forEachTenant(db: DataSource, fn: (tenantId: string) => Promise<void>, log?: Logger) {
  const rows: { id: string; slug: string }[] = await runAsSystem(() => db.query(`SELECT id, slug FROM tenants WHERE active ORDER BY is_platform DESC, slug`));
  for (const t of rows) {
    try {
      await runWithTenant(t.id, () => fn(t.id));
    } catch (err) {
      (log ?? logger).error(`Rotina falhou para a empresa ${t.slug}: ${err instanceof Error ? err.message : err}`);
    }
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { currentActor } from '../../common/tenancy/tenant-context.js';

export interface AuditChange {
  field: string;
  from?: unknown;
  to?: unknown;
  /** Senha, chave ou credencial: registra só que mudou. */
  secret?: boolean;
}

export interface AuditEntry {
  action: 'create' | 'update' | 'delete' | 'action';
  entity: string;
  entityId?: string | null;
  entityName?: string | null;
  condominiumId?: string | null;
  /** O que foi feito, para ações que não são cadastro (ex.: "Enviou o resumo"). */
  label?: string;
  changes?: AuditChange[];
}

export interface AuditQuery {
  from?: Date;
  to?: Date;
  condominiumId?: string;
  actorId?: string;
  entity?: string;
  entityId?: string;
  search?: string;
  /** Inclui o que só a plataforma vê. */
  internal?: boolean;
  /** Página seguinte: id do último item recebido. */
  before?: string;
  limit?: number;
}

/** Nome do registro quando quem chamou só informou o id ($8 = tipo, $9 = id). */
const NAME_OF = `CASE $8::varchar
  WHEN 'condominium' THEN (SELECT name FROM condominiums WHERE id::text = $9)
  WHEN 'unit' THEN (SELECT CASE WHEN block = '' THEN number ELSE block || ' · ' || number END FROM units WHERE id::text = $9)
  WHEN 'connection' THEN (SELECT name FROM provider_connections WHERE id::text = $9)
  WHEN 'reservoir' THEN (SELECT name FROM reservoirs WHERE id::text = $9)
  WHEN 'user' THEN (SELECT name FROM users WHERE id::text = $9)
  WHEN 'metam' THEN (SELECT name FROM devices WHERE id::text = $9)
END`;

const COLUMNS = `id::text, at, request_id AS "requestId", actor_id AS "actorId", actor_name AS "actorName", actor_email AS "actorEmail",
  actor_support AS "actorSupport", ip, action, entity, entity_id AS "entityId", entity_name AS "entityName", condominium_id AS "condominiumId", label, changes`;

/**
 * Registro de quem alterou o quê. Os cadastros são gravados por gatilhos no banco (migration
 * AuditLog); aqui ficam as ações que não são cadastro e as consultas.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /** Registra uma ação de quem está na requisição. Sem autor (rotina automática), não faz nada. */
  async record(e: AuditEntry): Promise<void> {
    const actor = currentActor();
    if (!actor) return;
    try {
      await this.db.query(
        `INSERT INTO audit_log (request_id, actor_id, actor_name, actor_email, actor_support, ip, action, entity, entity_id, entity_name, condominium_id, label, changes, internal)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::varchar, $9::varchar, coalesce($10, ${NAME_OF}),
           coalesce($11, CASE WHEN $8::varchar = 'unit' THEN (SELECT condominium_id FROM units WHERE id::text = $9) END), $12, $13,
           $8::varchar = 'connection' AND EXISTS (SELECT 1 FROM provider_connections WHERE id::text = $9 AND audit_internal(provider_code)))`,
        [
          actor.requestId,
          actor.id,
          actor.name.slice(0, 200),
          actor.email ?? null,
          !!actor.support,
          actor.ip ?? null,
          e.action,
          e.entity,
          e.entityId ?? null,
          e.entityName?.slice(0, 300) ?? null,
          e.condominiumId ?? null,
          e.label?.slice(0, 300) ?? null,
          JSON.stringify(e.changes ?? []),
        ],
      );
    } catch (err) {
      this.logger.error(`Não foi possível registrar a alteração (${e.entity} ${e.entityId ?? ''}): ${err instanceof Error ? err.message : err}`);
    }
  }

  /**
   * Alterações da empresa, da mais recente para a mais antiga. O que uma mesma operação fez em
   * vários registros iguais (ex.: 200 unidades importadas) vem numa linha só, com a quantidade.
   */
  async list(f: AuditQuery) {
    const limit = Math.min(Math.max(f.limit ?? 50, 1), 200);
    const { where, params } = this.filters(f);
    // Os filtros valem para as linhas; a paginação, para os grupos já formados.
    const having = f.before ? `HAVING max(id) < $${params.push(f.before)}::bigint` : '';
    const max = `$${params.push(limit + 1)}`;
    const rows: { id: string; count: number }[] = await this.db.query(
      `WITH g AS (
         SELECT max(id) AS id, count(*)::int AS n FROM audit_log WHERE ${where}
          GROUP BY coalesce(request_id::text, id::text), entity, action, label
         ${having}
          ORDER BY 1 DESC LIMIT ${max}
       )
       SELECT ${COLUMNS.replace('id::text', 'a.id::text')}, g.n AS count FROM g JOIN audit_log a ON a.id = g.id ORDER BY g.id DESC`,
      params,
    );
    const items = rows.slice(0, limit);
    return { items, next: rows.length > limit ? items[items.length - 1].id : null };
  }

  /** Todos os registros de uma linha agrupada. */
  group(requestId: string, entity: string, action: string, internal = false) {
    return this.db.query(`SELECT ${COLUMNS} FROM audit_log WHERE request_id = $1 AND entity = $2 AND action = $3 AND ($4 OR NOT internal) ORDER BY id LIMIT 500`, [requestId, entity, action, internal]);
  }

  /** Linhas para a planilha (sem agrupar). */
  async exportRows(f: AuditQuery): Promise<Record<string, unknown>[]> {
    const { where, params } = this.filters(f);
    return this.db.query(`SELECT ${COLUMNS} FROM audit_log WHERE ${where} ORDER BY id DESC LIMIT 20000`, params);
  }

  /** Quem aparece no registro (inclusive usuários já excluídos), para o filtro da tela. */
  actors() {
    return this.db.query(
      `SELECT DISTINCT ON (actor_id) actor_id AS "id", actor_name AS "name", actor_email AS "email"
         FROM audit_log WHERE actor_id IS NOT NULL AND NOT internal ORDER BY actor_id, id DESC`,
    );
  }

  private filters(f: AuditQuery) {
    const params: unknown[] = [];
    const cond: string[] = [f.internal ? 'true' : 'NOT internal'];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      cond.push(sql.replaceAll('?', `$${params.length}`));
    };
    if (f.from) add('at >= ?', f.from);
    if (f.to) add('at < ?', f.to);
    if (f.condominiumId) add('condominium_id = ?', f.condominiumId);
    if (f.actorId) add('actor_id = ?', f.actorId);
    if (f.entity) add('entity = ?', f.entity);
    if (f.entityId) add('entity_id = ?', f.entityId);
    const s = f.search?.trim();
    if (s) add(`(entity_name ILIKE ? OR actor_name ILIKE ? OR label ILIKE ?)`, `%${s.replace(/[\\%_]/g, '\\$&')}%`);
    return { where: cond.join(' AND '), params };
  }
}

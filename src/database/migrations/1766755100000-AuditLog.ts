import { MigrationInterface, QueryRunner } from 'typeorm';

const POLICY = `(coalesce(current_setting('app.tenant_id', true), '') = ''
  OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;

/**
 * Registro de quem alterou o quê. Um gatilho em cada tabela de cadastro grava os campos que mudaram,
 * com o valor de antes e o de depois, sempre que a operação tem autor (app.actor, preenchido pela
 * aplicação a partir de quem fez a requisição). Rotinas automáticas não têm autor e não entram.
 *
 * Tabela nova de cadastro: na migration dela, depois do CREATE TABLE, chame
 *   SELECT audit_attach('minha_tabela', 'nome_da_entidade', ARRAY['colunas', 'ignoradas']);
 * A aplicação só lê e acrescenta: não há permissão para alterar nem apagar o registro.
 */
export class AuditLog1766755100000 implements MigrationInterface {
  name = 'AuditLog1766755100000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE audit_log (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        tenant_id uuid NOT NULL DEFAULT (nullif(current_setting('app.tenant_id', true), ''))::uuid REFERENCES tenants(id) ON DELETE CASCADE,
        at timestamptz NOT NULL DEFAULT clock_timestamp(),
        request_id uuid,
        actor_id uuid,
        actor_name varchar(200) NOT NULL,
        actor_email varchar(200),
        actor_support boolean NOT NULL DEFAULT false,
        ip varchar(64),
        action varchar(20) NOT NULL,
        entity varchar(60) NOT NULL,
        entity_id varchar(100),
        entity_name varchar(300),
        condominium_id uuid,
        label varchar(300),
        changes jsonb NOT NULL DEFAULT '[]',
        internal boolean NOT NULL DEFAULT false
      )`);
    // Integrações que só a plataforma enxerga: o registro delas também não aparece para a empresa cliente.
    await q.query(`CREATE FUNCTION audit_internal(provider text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $fn$ SELECT coalesce(provider IN ('acquax'), false) $fn$`);
    await q.query(`CREATE INDEX idx_audit_log_tenant ON audit_log (tenant_id, id DESC)`);
    await q.query(`CREATE INDEX idx_audit_log_condo ON audit_log (condominium_id, id DESC) WHERE condominium_id IS NOT NULL`);
    await q.query(`CREATE INDEX idx_audit_log_request ON audit_log (request_id)`);
    await q.query(`ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY`);
    await q.query(`CREATE POLICY tenant_isolation ON audit_log USING ${POLICY} WITH CHECK ${POLICY}`);
    await q.query(`REVOKE ALL ON audit_log FROM sigmapi_tenant`);
    await q.query(`GRANT SELECT, INSERT ON audit_log TO sigmapi_tenant`);

    // Valor legível: nome no lugar do id de condomínio, unidade e dispositivo; textos longos cortados.
    await q.query(`
      CREATE FUNCTION audit_value(field text, v jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $fn$
      DECLARE t text; label text;
      BEGIN
        IF v IS NULL OR jsonb_typeof(v) = 'null' THEN RETURN NULL; END IF;
        t := v #>> '{}';
        IF field = 'condominium_id' THEN SELECT name INTO label FROM condominiums WHERE id = t::uuid;
        ELSIF field = 'unit_id' THEN SELECT CASE WHEN block = '' THEN number ELSE block || ' · ' || number END INTO label FROM units WHERE id = t::uuid;
        ELSIF field IN ('device_id', 'old_device_id', 'new_device_id') THEN SELECT name INTO label FROM devices WHERE id = t::uuid;
        END IF;
        IF label IS NOT NULL THEN RETURN to_jsonb(label); END IF;
        IF t LIKE 'data:%' THEN RETURN to_jsonb('(imagem)'::text); END IF;
        IF length(t) > 400 THEN RETURN to_jsonb(left(t, 400) || '…'); END IF;
        RETURN v;
      END $fn$`);

    // Diferença entre duas versões do registro. Segredos entram só como "mudou", sem o valor.
    await q.query(`
      CREATE FUNCTION audit_diff(o jsonb, n jsonb, ignored text[], prefix text DEFAULT '') RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $fn$
      DECLARE k text; a jsonb; b jsonb; out jsonb := '[]';
      BEGIN
        FOR k IN SELECT DISTINCT x FROM (SELECT jsonb_object_keys(coalesce(o, '{}')) AS x UNION ALL SELECT jsonb_object_keys(coalesce(n, '{}'))) s ORDER BY 1 LOOP
          IF prefix = '' AND k = ANY(ignored) THEN CONTINUE; END IF;
          a := nullif(o -> k, 'null'); b := nullif(n -> k, 'null');
          IF a IN ('""', '{}', '[]') THEN a := NULL; END IF;
          IF b IN ('""', '{}', '[]') THEN b := NULL; END IF;
          IF a IS NOT DISTINCT FROM b THEN CONTINUE; END IF;
          IF k ~* '(password|senha|secret|token|credential|_hash|api_?key|access_?key|private_?key)' THEN
            out := out || jsonb_build_array(jsonb_build_object('field', prefix || k, 'secret', true));
          ELSIF (a IS NULL OR jsonb_typeof(a) = 'object') AND (b IS NULL OR jsonb_typeof(b) = 'object') THEN
            out := out || audit_diff(a, b, ignored, prefix || k || '.');
          ELSE
            out := out || jsonb_build_array(jsonb_build_object('field', prefix || k, 'from', audit_value(k, a), 'to', audit_value(k, b)));
          END IF;
        END LOOP;
        RETURN out;
      END $fn$`);

    // SECURITY DEFINER: consulta nomes e grava mesmo quando a operação roda sem empresa na sessão.
    await q.query(`
      CREATE FUNCTION audit_capture() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
      DECLARE
        actor jsonb; o jsonb; n jsonb; r jsonb; diff jsonb;
        ignored text[] := string_to_array(TG_ARGV[1], ',') || ARRAY['id', 'tenant_id', 'created_at', 'updated_at'];
        condo uuid;
      BEGIN
        actor := convert_from(decode(current_setting('app.actor', true), 'hex'), 'UTF8')::jsonb;
        IF TG_OP <> 'INSERT' THEN o := to_jsonb(OLD); END IF;
        IF TG_OP <> 'DELETE' THEN n := to_jsonb(NEW); END IF;
        r := coalesce(n, o);
        diff := audit_diff(o, n, ignored);
        IF TG_OP = 'UPDATE' AND diff = '[]' THEN RETURN NULL; END IF;
        IF TG_TABLE_NAME = 'condominiums' THEN condo := (r ->> 'id')::uuid;
        ELSIF r ? 'condominium_id' THEN condo := coalesce(n ->> 'condominium_id', o ->> 'condominium_id')::uuid;
        ELSIF r ? 'unit_id' THEN
          SELECT condominium_id INTO condo FROM units WHERE id = coalesce(n ->> 'unit_id', o ->> 'unit_id')::uuid;
        ELSIF r ? 'meter_id' THEN
          SELECT u.condominium_id INTO condo FROM meters m JOIN units u ON u.id = m.unit_id WHERE m.id = (r ->> 'meter_id')::uuid;
        END IF;
        INSERT INTO audit_log (tenant_id, request_id, actor_id, actor_name, actor_email, actor_support, ip, action, entity, entity_id, entity_name, condominium_id, changes, internal)
        VALUES (
          CASE WHEN TG_TABLE_NAME = 'tenants' THEN (r ->> 'id')::uuid ELSE (r ->> 'tenant_id')::uuid END,
          (actor ->> 'requestId')::uuid, (actor ->> 'id')::uuid, left(actor ->> 'name', 200), left(actor ->> 'email', 200),
          coalesce((actor ->> 'support')::boolean, false), left(actor ->> 'ip', 64),
          CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'UPDATE' THEN 'update' ELSE 'delete' END,
          TG_ARGV[0], r ->> 'id',
          left(coalesce(r ->> 'name', CASE WHEN r ? 'number' THEN concat_ws(' · ', nullif(r ->> 'block', ''), r ->> 'number') END, r ->> 'code', r ->> 'new_code', r ->> 'label',
            CASE WHEN r ? 'meter_id' THEN (SELECT code FROM meters WHERE id = (r ->> 'meter_id')::uuid) END), 300),
          condo, diff, TG_TABLE_NAME = 'provider_connections' AND (audit_internal(o ->> 'provider_code') OR audit_internal(n ->> 'provider_code')));
        RETURN NULL;
      EXCEPTION WHEN OTHERS THEN
        -- O registro nunca impede o trabalho de quem está usando o painel.
        RAISE WARNING 'registro de alterações falhou em %: %', TG_TABLE_NAME, SQLERRM;
        RETURN NULL;
      END $fn$`);

    await q.query(`
      CREATE FUNCTION audit_attach(tbl regclass, entity text, ignored text[] DEFAULT '{}', ops text DEFAULT 'INSERT OR UPDATE OR DELETE') RETURNS void LANGUAGE plpgsql AS $fn$
      BEGIN
        EXECUTE format('DROP TRIGGER IF EXISTS audit_row ON %s', tbl);
        EXECUTE format(
          'CREATE TRIGGER audit_row AFTER %s ON %s FOR EACH ROW WHEN (coalesce(current_setting(''app.actor'', true), '''') <> '''') EXECUTE FUNCTION audit_capture(%L, %L)',
          ops, tbl, entity, array_to_string(ignored, ','));
      END $fn$`);

    const tables: [string, string, string[]?, string?][] = [
      ['condominiums', 'condominium'],
      ['units', 'unit'],
      ['condo_contacts', 'contact'],
      ['meters', 'meter'],
      ['meter_replacements', 'meter_replacement', ['meter_id', 'created_by']],
      // A leitura já tem autor; só interessa a conferência (corrigir, aceitar, descartar).
      ['field_readings', 'field_reading', ['unit_id', 'condominium_id', 'applied_device_id', 'reviewed_by', 'reviewed_at', 'issues', 'ai_status', 'ai_attempts', 'ai_at', 'ai'], 'UPDATE'],
      ['reservoirs', 'reservoir', ['provider_data']],
      // Dispositivos nascem das integrações; só interessa o que alguém mudou ou excluiu.
      ['devices', 'device', ['status', 'last_seen_at', 'metadata'], 'UPDATE OR DELETE'],
      ['alert_rules', 'alert_rule'],
      // A mudança de alcance é registrada pela aplicação, com os nomes dos condomínios.
      ['users', 'user', ['last_login_at', 'sessions_valid_from', 'access_scope']],
      ['api_keys', 'api_key', ['last_used_at', 'prefix']],
      ['webhook_subscriptions', 'webhook', ['last_status', 'last_delivery_at']],
      ['provider_connections', 'connection', ['last_sync_at', 'sync_cursor', 'last_error', 'next_sync_at', 'failure_count', 'health']],
      ['tenants', 'tenant'],
    ];
    for (const [table, entity, ignored = [], ops = 'INSERT OR UPDATE OR DELETE'] of tables) {
      await q.query(`SELECT audit_attach($1::regclass, $2, $3::text[], $4)`, [table, entity, ignored, ops]);
    }
  }

  async down(q: QueryRunner): Promise<void> {
    // CASCADE remove junto os gatilhos de todas as tabelas.
    await q.query(`DROP FUNCTION audit_capture() CASCADE`);
    await q.query(`DROP FUNCTION audit_attach(regclass, text, text[], text)`);
    await q.query(`DROP FUNCTION audit_diff(jsonb, jsonb, text[], text)`);
    await q.query(`DROP FUNCTION audit_value(text, jsonb)`);
    await q.query(`DROP FUNCTION audit_internal(text)`);
    await q.query(`DROP TABLE audit_log`);
  }
}

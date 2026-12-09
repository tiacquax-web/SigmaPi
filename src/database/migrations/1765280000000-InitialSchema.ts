import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Esquema inicial. A tabela `readings` vira hypertable do TimescaleDB, com
 * compressão automática após 7 dias e um agregado contínuo por hora
 * (readings_hourly) para dashboards e relatórios rápidos.
 */
export class InitialSchema1765280000000 implements MigrationInterface {
  name = 'InitialSchema1765280000000';

  async up(q: QueryRunner): Promise<void> {
    const [{ available }] = await q.query(
      `SELECT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb') AS available`,
    );
    const timescale = Boolean(available);
    if (timescale) {
      await q.query(`CREATE EXTENSION IF NOT EXISTS timescaledb`);
    } else {
      // Sem TimescaleDB (ex.: Postgres gerenciado simples): cria equivalentes de
      // time_bucket() e last() para que as consultas continuem funcionando.
      await createTimescaleFallbacks(q);
    }
    await q.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto`);

    await q.query(`
      CREATE TABLE provider_connections (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        provider_code varchar(50) NOT NULL,
        name varchar(150) NOT NULL,
        enabled boolean NOT NULL DEFAULT true,
        credentials jsonb NOT NULL DEFAULT '{}',
        settings jsonb NOT NULL DEFAULT '{}',
        webhook_secret varchar(200),
        last_sync_at timestamptz,
        sync_cursor timestamptz,
        last_error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);

    await q.query(`
      CREATE TABLE devices (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        connection_id uuid NOT NULL REFERENCES provider_connections(id) ON DELETE CASCADE,
        external_id varchar(150) NOT NULL,
        name varchar(200) NOT NULL,
        kind varchar(20) NOT NULL DEFAULT 'other',
        status varchar(20) NOT NULL DEFAULT 'unknown',
        last_seen_at timestamptz,
        location jsonb,
        metadata jsonb NOT NULL DEFAULT '{}',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (connection_id, external_id)
      )`);
    await q.query(`CREATE INDEX idx_devices_kind_status ON devices (kind, status)`);

    await q.query(`
      CREATE TABLE meters (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        device_id uuid UNIQUE REFERENCES devices(id) ON DELETE SET NULL,
        code varchar(100) NOT NULL UNIQUE,
        name varchar(200) NOT NULL,
        utility varchar(20) NOT NULL DEFAULT 'water',
        unit varchar(20) NOT NULL DEFAULT 'm3',
        consumer_unit varchar(150),
        group_name varchar(150),
        multiplier double precision NOT NULL DEFAULT 1,
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);

    await q.query(`
      CREATE TABLE reservoirs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        device_id uuid UNIQUE REFERENCES devices(id) ON DELETE SET NULL,
        name varchar(200) NOT NULL,
        group_name varchar(150),
        capacity_liters double precision NOT NULL,
        height_cm double precision,
        min_level_percent double precision NOT NULL DEFAULT 20,
        max_level_percent double precision NOT NULL DEFAULT 95,
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);

    await q.query(`
      CREATE TABLE readings (
        time timestamptz NOT NULL,
        device_id uuid NOT NULL,
        metric varchar(50) NOT NULL,
        value double precision NOT NULL,
        unit varchar(20),
        raw jsonb,
        received_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (time, device_id, metric)
      )`);
    await q.query(`CREATE INDEX idx_readings_device_metric_time ON readings (device_id, metric, time DESC)`);
    if (timescale) await this.timescaleFeatures(q);
    await q.query(`
      CREATE TABLE alert_rules (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name varchar(200) NOT NULL,
        device_id uuid REFERENCES devices(id) ON DELETE CASCADE,
        device_kind varchar(20),
        metric varchar(50) NOT NULL,
        condition varchar(20) NOT NULL,
        threshold double precision NOT NULL,
        severity varchar(20) NOT NULL DEFAULT 'warning',
        auto_resolve boolean NOT NULL DEFAULT true,
        notify jsonb NOT NULL DEFAULT '{}',
        enabled boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);

    await q.query(`
      CREATE TABLE alerts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        rule_id uuid REFERENCES alert_rules(id) ON DELETE SET NULL,
        device_id uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
        severity varchar(20) NOT NULL,
        status varchar(20) NOT NULL DEFAULT 'open',
        message text NOT NULL,
        value double precision,
        triggered_at timestamptz NOT NULL,
        acknowledged_at timestamptz,
        acknowledged_by varchar(150),
        resolved_at timestamptz
      )`);
    await q.query(`CREATE INDEX idx_alerts_status_triggered ON alerts (status, triggered_at)`);
    await q.query(`CREATE INDEX idx_alerts_rule_device_status ON alerts (rule_id, device_id, status)`);

    await q.query(`
      CREATE TABLE api_keys (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name varchar(150) NOT NULL,
        prefix varchar(20) NOT NULL,
        key_hash varchar(64) NOT NULL UNIQUE,
        scopes text[] NOT NULL DEFAULT '{}',
        enabled boolean NOT NULL DEFAULT true,
        expires_at timestamptz,
        last_used_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);

    await q.query(`
      CREATE TABLE webhook_subscriptions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name varchar(150) NOT NULL,
        url varchar(500) NOT NULL,
        events text[] NOT NULL,
        secret varchar(100) NOT NULL,
        enabled boolean NOT NULL DEFAULT true,
        last_status varchar(100),
        last_delivery_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
  }

  private async timescaleFeatures(q: QueryRunner): Promise<void> {
    await q.query(`SELECT create_hypertable('readings', 'time', chunk_time_interval => interval '1 day')`);
    await q.query(`
      ALTER TABLE readings SET (
        timescaledb.compress,
        timescaledb.compress_segmentby = 'device_id, metric',
        timescaledb.compress_orderby = 'time DESC'
      )`);
    await q.query(`SELECT add_compression_policy('readings', interval '7 days')`);

    await q.query(`
      CREATE MATERIALIZED VIEW readings_hourly
      WITH (timescaledb.continuous) AS
      SELECT time_bucket(interval '1 hour', time) AS bucket, device_id, metric,
             avg(value) AS avg, min(value) AS min, max(value) AS max,
             last(value, time) AS last, count(*) AS count
        FROM readings
       GROUP BY bucket, device_id, metric
      WITH NO DATA`);
    await q.query(`
      SELECT add_continuous_aggregate_policy('readings_hourly',
        start_offset => interval '3 days', end_offset => interval '1 hour', schedule_interval => interval '15 minutes')`);

  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS webhook_subscriptions`);
    await q.query(`DROP TABLE IF EXISTS api_keys`);
    await q.query(`DROP TABLE IF EXISTS alerts`);
    await q.query(`DROP TABLE IF EXISTS alert_rules`);
    await q.query(`DROP MATERIALIZED VIEW IF EXISTS readings_hourly`);
    await q.query(`DROP TABLE IF EXISTS readings`);
    await q.query(`DROP TABLE IF EXISTS reservoirs`);
    await q.query(`DROP TABLE IF EXISTS meters`);
    await q.query(`DROP TABLE IF EXISTS devices`);
    await q.query(`DROP TABLE IF EXISTS provider_connections`);
  }
}

async function createTimescaleFallbacks(q: QueryRunner): Promise<void> {
  await q.query(`
    CREATE OR REPLACE FUNCTION time_bucket(bucket interval, ts timestamptz) RETURNS timestamptz
    LANGUAGE sql IMMUTABLE AS $$
      SELECT CASE
        WHEN extract(month FROM bucket) > 0 OR extract(year FROM bucket) > 0 THEN date_trunc('month', ts)
        ELSE date_bin(bucket, ts, timestamptz '2000-01-03 00:00:00+00')
      END
    $$`);
  await q.query(`
    CREATE OR REPLACE FUNCTION time_bucket(bucket interval, ts timestamptz, tz text) RETURNS timestamptz
    LANGUAGE sql STABLE AS $$
      SELECT CASE
        WHEN extract(month FROM bucket) > 0 OR extract(year FROM bucket) > 0
          THEN date_trunc('month', ts AT TIME ZONE tz) AT TIME ZONE tz
        ELSE date_bin(bucket, ts AT TIME ZONE tz, timestamp '2000-01-03 00:00:00') AT TIME ZONE tz
      END
    $$`);
  await q.query(`
    CREATE OR REPLACE FUNCTION sigmapi_last_sfunc(state float8[], v float8, t timestamptz) RETURNS float8[]
    LANGUAGE sql IMMUTABLE AS $$
      SELECT CASE WHEN state IS NULL OR extract(epoch FROM t) >= state[2]
                  THEN ARRAY[v, extract(epoch FROM t)::float8] ELSE state END
    $$`);
  await q.query(`
    CREATE OR REPLACE FUNCTION sigmapi_last_final(state float8[]) RETURNS float8
    LANGUAGE sql IMMUTABLE AS $$ SELECT state[1] $$`);
  await q.query(`DROP AGGREGATE IF EXISTS last(float8, timestamptz)`);
  await q.query(`
    CREATE AGGREGATE last(float8, timestamptz) (
      SFUNC = sigmapi_last_sfunc, STYPE = float8[], FINALFUNC = sigmapi_last_final
    )`);
}

import { MigrationInterface, QueryRunner } from 'typeorm';

const POLICY = `(coalesce(current_setting('app.tenant_id', true), '') = ''
  OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;

/**
 * Prazo do dado bruto por integração (desligado até alguém ligar) e economia de disco que não
 * apaga nada: compactar as leituras com 3 dias em vez de 7 e compactar também o resumo por hora.
 */
export class ReadingRetention1766900000000 implements MigrationInterface {
  name = 'ReadingRetention1766900000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE reading_retention (
        connection_id uuid PRIMARY KEY REFERENCES provider_connections(id) ON DELETE CASCADE,
        tenant_id uuid NOT NULL DEFAULT (nullif(current_setting('app.tenant_id', true), ''))::uuid REFERENCES tenants(id) ON DELETE CASCADE,
        enabled boolean NOT NULL DEFAULT false,
        raw_days int NOT NULL DEFAULT 90 CHECK (raw_days BETWEEN 60 AND 3650),
        cleaned_until timestamptz,
        last_run_at timestamptz,
        removed_total bigint NOT NULL DEFAULT 0,
        last_error text,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`ALTER TABLE reading_retention ENABLE ROW LEVEL SECURITY`);
    await q.query(`CREATE POLICY tenant_isolation ON reading_retention USING ${POLICY} WITH CHECK ${POLICY}`);
    const role = await q.query(`SELECT 1 FROM pg_roles WHERE rolname = 'sigmapi_tenant'`);
    if (role.length) await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON reading_retention TO sigmapi_tenant`);
    await q.query(`SELECT audit_attach('reading_retention', 'reading_retention', ARRAY['connection_id', 'cleaned_until', 'last_run_at', 'removed_total', 'last_error'])`);

    await q.query(`ALTER TABLE ingested_files ADD COLUMN readings_covered int NOT NULL DEFAULT 0`);

    if (await hasTimescale(q)) {
      await setReadingsCompression(q, '3 days');
      await q.query(`ALTER MATERIALIZED VIEW readings_hourly SET (timescaledb.compress = true)`);
      // Depois da janela de atualização do resumo (3 dias), que não pode cair em trecho compactado.
      await q.query(`SELECT add_compression_policy('readings_hourly', interval '7 days', if_not_exists => true)`);
    }
  }

  async down(q: QueryRunner): Promise<void> {
    if (await hasTimescale(q)) {
      // O resumo já compactado continua assim; só a rotina deixa de existir.
      await q.query(`SELECT remove_compression_policy('readings_hourly', if_exists => true)`);
      await setReadingsCompression(q, '7 days');
    }
    await q.query(`ALTER TABLE ingested_files DROP COLUMN readings_covered`);
    await q.query(`DROP TABLE reading_retention`);
  }
}

async function hasTimescale(q: QueryRunner): Promise<boolean> {
  const rows = await q.query(`SELECT 1 FROM pg_extension WHERE extname = 'timescaledb'`);
  return rows.length > 0;
}

async function setReadingsCompression(q: QueryRunner, after: string): Promise<void> {
  await q.query(`SELECT remove_compression_policy('readings', if_exists => true)`);
  await q.query(`SELECT add_compression_policy('readings', $1::interval)`, [after]);
}

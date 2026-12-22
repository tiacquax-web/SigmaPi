import { MigrationInterface, QueryRunner } from 'typeorm';

const POLICY = `(coalesce(current_setting('app.tenant_id', true), '') = ''
  OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;

/**
 * Trocas de medidor. O medidor (tabela meters) continua o mesmo ponto de medição da unidade;
 * cada troca guarda o aparelho retirado e as leituras do visor na retirada e na instalação,
 * que permitem emendar os dois totalizadores (ver meters/meter-series.ts).
 */
export class MeterReplacements1766712400000 implements MigrationInterface {
  name = 'MeterReplacements1766712400000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE meter_replacements (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL DEFAULT (nullif(current_setting('app.tenant_id', true), ''))::uuid REFERENCES tenants(id) ON DELETE CASCADE,
        meter_id uuid NOT NULL REFERENCES meters(id) ON DELETE CASCADE,
        replaced_at timestamptz NOT NULL,
        old_device_id uuid REFERENCES devices(id) ON DELETE SET NULL,
        new_device_id uuid REFERENCES devices(id) ON DELETE SET NULL,
        old_code varchar(100) NOT NULL,
        new_code varchar(100) NOT NULL,
        old_multiplier double precision NOT NULL,
        new_multiplier double precision NOT NULL,
        old_final_reading double precision,
        new_initial_reading double precision NOT NULL,
        reason varchar(300),
        created_by varchar(150),
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE UNIQUE INDEX idx_meter_replacements_meter ON meter_replacements (meter_id, replaced_at)`);
    await q.query(`CREATE INDEX idx_meter_replacements_old_device ON meter_replacements (old_device_id)`);
    await q.query(`CREATE INDEX idx_meter_replacements_tenant ON meter_replacements (tenant_id)`);
    await q.query(`ALTER TABLE meter_replacements ENABLE ROW LEVEL SECURITY`);
    await q.query(`CREATE POLICY tenant_isolation ON meter_replacements USING ${POLICY} WITH CHECK ${POLICY}`);
    const role = await q.query(`SELECT 1 FROM pg_roles WHERE rolname = 'sigmapi_tenant'`);
    if (role.length) await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON meter_replacements TO sigmapi_tenant`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS meter_replacements`);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

const POLICY = `(coalesce(current_setting('app.tenant_id', true), '') = ''
  OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;

/** Leitura em campo: leituras do leiturista (com foto), fila de conferência e ajustes por empresa. */
export class FieldReadings1766712210000 implements MigrationInterface {
  name = 'FieldReadings1766712210000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS field_settings jsonb NOT NULL DEFAULT '{}'`);
    await q.query(`
      CREATE TABLE field_readings (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL DEFAULT (nullif(current_setting('app.tenant_id', true), ''))::uuid REFERENCES tenants(id) ON DELETE CASCADE,
        meter_id uuid NOT NULL REFERENCES meters(id) ON DELETE CASCADE,
        unit_id uuid REFERENCES units(id) ON DELETE SET NULL,
        condominium_id uuid REFERENCES condominiums(id) ON DELETE CASCADE,
        source varchar(20) NOT NULL DEFAULT 'reader',
        value double precision,
        original_value double precision,
        read_at timestamptz NOT NULL,
        received_at timestamptz NOT NULL DEFAULT now(),
        previous_value double precision,
        previous_at timestamptz,
        telemetry_value double precision,
        occurrence varchar(30),
        note text,
        issues text[] NOT NULL DEFAULT '{}',
        status varchar(20) NOT NULL,
        applied_device_id uuid,
        has_photo boolean NOT NULL DEFAULT false,
        reader_id uuid,
        reader_name varchar(150),
        latitude double precision,
        longitude double precision,
        reviewed_by varchar(150),
        reviewed_at timestamptz,
        review_note text
      )`);
    await q.query(`CREATE INDEX idx_field_readings_meter ON field_readings (meter_id, read_at DESC)`);
    await q.query(`CREATE INDEX idx_field_readings_condo ON field_readings (condominium_id, status, read_at DESC)`);
    // Foto em tabela separada: a lista de leituras não carrega as imagens.
    await q.query(`
      CREATE TABLE field_photos (
        reading_id uuid PRIMARY KEY REFERENCES field_readings(id) ON DELETE CASCADE,
        tenant_id uuid NOT NULL DEFAULT (nullif(current_setting('app.tenant_id', true), ''))::uuid REFERENCES tenants(id) ON DELETE CASCADE,
        content_type varchar(40) NOT NULL,
        bytes bytea NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    // JPEG já é comprimido: não gastar CPU tentando comprimir de novo.
    await q.query(`ALTER TABLE field_photos ALTER COLUMN bytes SET STORAGE EXTERNAL`);
    for (const t of ['field_readings', 'field_photos']) {
      await q.query(`CREATE INDEX idx_${t}_tenant ON ${t} (tenant_id)`);
      await q.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
      await q.query(`CREATE POLICY tenant_isolation ON ${t} USING ${POLICY} WITH CHECK ${POLICY}`);
      await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${t} TO sigmapi_tenant`);
    }
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS field_photos`);
    await q.query(`DROP TABLE IF EXISTS field_readings`);
    await q.query(`ALTER TABLE tenants DROP COLUMN IF EXISTS field_settings`);
  }
}

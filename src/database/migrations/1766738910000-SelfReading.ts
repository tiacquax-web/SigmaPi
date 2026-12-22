import { MigrationInterface, QueryRunner } from 'typeorm';

const POLICY = `(coalesce(current_setting('app.tenant_id', true), '') = ''
  OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;
const TENANT = `tenant_id uuid NOT NULL DEFAULT (nullif(current_setting('app.tenant_id', true), ''))::uuid REFERENCES tenants(id) ON DELETE CASCADE`;

/** Autoleitura: período aberto em cada condomínio e o link de cada unidade. */
export class SelfReading1766738910000 implements MigrationInterface {
  name = 'SelfReading1766738910000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE self_reading_periods (
        condominium_id uuid PRIMARY KEY REFERENCES condominiums(id) ON DELETE CASCADE,
        ${TENANT},
        opened_at timestamptz NOT NULL,
        closes_at timestamptz NOT NULL,
        opened_by varchar(150)
      )`);
    // O link é o mesmo todo mês, e o gestor precisa copiá-lo de novo: por isso não é guardado como hash.
    // Ele só permite enviar leitura da própria unidade, e só com o período aberto.
    await q.query(`
      CREATE TABLE self_reading_links (
        unit_id uuid PRIMARY KEY REFERENCES units(id) ON DELETE CASCADE,
        ${TENANT},
        token varchar(40) NOT NULL UNIQUE,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    for (const t of ['self_reading_periods', 'self_reading_links']) {
      await q.query(`CREATE INDEX idx_${t}_tenant ON ${t} (tenant_id)`);
      await q.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
      await q.query(`CREATE POLICY tenant_isolation ON ${t} USING ${POLICY} WITH CHECK ${POLICY}`);
      await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${t} TO sigmapi_tenant`);
    }
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS self_reading_links`);
    await q.query(`DROP TABLE IF EXISTS self_reading_periods`);
  }
}

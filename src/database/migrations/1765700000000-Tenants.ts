import { MigrationInterface, QueryRunner } from 'typeorm';

/** Tabelas que pertencem a uma empresa. Ao criar uma nova tabela de dados, inclua aqui (em outra migration). */
export const TENANT_TABLES = [
  'provider_connections',
  'devices',
  'meters',
  'reservoirs',
  'alert_rules',
  'alerts',
  'api_keys',
  'webhook_subscriptions',
  'ingested_files',
  'users',
  'condominiums',
  'condo_contacts',
  'units',
  'notification_log',
];

/** Política: '' = processo do sistema (vê tudo); senão, só as linhas da empresa. */
const POLICY = `(coalesce(current_setting('app.tenant_id', true), '') = ''
  OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;

/**
 * Multiempresa: cada empresa (tenant) com marca própria e dados isolados pelo banco
 * (row-level security). Os dados existentes ficam na empresa da plataforma (SigmaPi).
 */
export class Tenants1765700000000 implements MigrationInterface {
  name = 'Tenants1765700000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE tenants (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        slug varchar(60) NOT NULL UNIQUE,
        name varchar(150) NOT NULL,
        is_platform boolean NOT NULL DEFAULT false,
        active boolean NOT NULL DEFAULT true,
        branding jsonb NOT NULL DEFAULT '{}',
        domains text[] NOT NULL DEFAULT '{}',
        limits jsonb NOT NULL DEFAULT '{}',
        notes text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE UNIQUE INDEX idx_tenants_platform ON tenants (is_platform) WHERE is_platform`);
    const [platform] = await q.query(
      `INSERT INTO tenants (slug, name, is_platform, branding) VALUES ('sigmapi', 'SigmaPi', true, '{"productName":"SigmaPi"}') RETURNING id`,
    );

    for (const t of TENANT_TABLES) {
      await q.query(`ALTER TABLE ${t} ADD COLUMN tenant_id uuid REFERENCES tenants(id) ON DELETE CASCADE`);
      await q.query(`UPDATE ${t} SET tenant_id = $1`, [platform.id]);
      await q.query(`ALTER TABLE ${t} ALTER COLUMN tenant_id SET DEFAULT (nullif(current_setting('app.tenant_id', true), ''))::uuid`);
      await q.query(`ALTER TABLE ${t} ALTER COLUMN tenant_id SET NOT NULL`);
      await q.query(`CREATE INDEX idx_${t}_tenant ON ${t} (tenant_id)`);
      await q.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
      await q.query(`CREATE POLICY tenant_isolation ON ${t} USING ${POLICY} WITH CHECK ${POLICY}`);
    }

    // Código do medidor passa a ser único dentro de cada empresa.
    await q.query(`ALTER TABLE meters DROP CONSTRAINT IF EXISTS meters_code_key`);
    await q.query(`CREATE UNIQUE INDEX idx_meters_tenant_code ON meters (tenant_id, code)`);

    // Papel usado pela aplicação nas consultas: sem ser dono das tabelas, as políticas valem.
    await q.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigmapi_tenant') THEN
          CREATE ROLE sigmapi_tenant NOLOGIN;
        END IF;
      END $$`);
    await q.query(`GRANT sigmapi_tenant TO CURRENT_USER`);
    await q.query(`GRANT USAGE ON SCHEMA public TO sigmapi_tenant`);
    await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sigmapi_tenant`);
    await q.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO sigmapi_tenant`);
    // Grant direto na hypertable para o TimescaleDB repassar aos chunks.
    await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON readings TO sigmapi_tenant`);
    await q.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sigmapi_tenant`);
    await q.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO sigmapi_tenant`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS idx_meters_tenant_code`);
    await q.query(`ALTER TABLE meters ADD CONSTRAINT meters_code_key UNIQUE (code)`);
    for (const t of TENANT_TABLES) {
      await q.query(`DROP POLICY IF EXISTS tenant_isolation ON ${t}`);
      await q.query(`ALTER TABLE ${t} DISABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE ${t} DROP COLUMN tenant_id`);
    }
    await q.query(`DROP TABLE tenants`);
  }
}

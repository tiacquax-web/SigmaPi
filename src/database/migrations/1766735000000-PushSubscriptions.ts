import { MigrationInterface, QueryRunner } from 'typeorm';

const POLICY = `(coalesce(current_setting('app.tenant_id', true), '') = ''
  OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;

/** Aparelhos que recebem aviso de alerta com o painel fechado (Web Push) e as chaves do servidor. */
export class PushSubscriptions1766735000000 implements MigrationInterface {
  name = 'PushSubscriptions1766735000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE push_subscriptions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL DEFAULT (nullif(current_setting('app.tenant_id', true), ''))::uuid REFERENCES tenants(id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        endpoint text NOT NULL UNIQUE,
        p256dh varchar(200) NOT NULL,
        auth varchar(100) NOT NULL,
        device_label varchar(120) NOT NULL DEFAULT '',
        min_severity varchar(20) NOT NULL DEFAULT 'warning',
        topics varchar(20) NOT NULL DEFAULT 'all',
        last_sent_at timestamptz,
        last_error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX idx_push_subscriptions_tenant ON push_subscriptions (tenant_id)`);
    await q.query(`CREATE INDEX idx_push_subscriptions_user ON push_subscriptions (user_id)`);
    await q.query(`ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY`);
    await q.query(`CREATE POLICY tenant_isolation ON push_subscriptions USING ${POLICY} WITH CHECK ${POLICY}`);

    // Segredos gerados pelo próprio sistema: só processos sem empresa (modo sistema) enxergam.
    await q.query(`
      CREATE TABLE system_secrets (
        name varchar(60) PRIMARY KEY,
        value jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`ALTER TABLE system_secrets ENABLE ROW LEVEL SECURITY`);
    const system = `(coalesce(current_setting('app.tenant_id', true), '') = '')`;
    await q.query(`CREATE POLICY system_only ON system_secrets USING ${system} WITH CHECK ${system}`);

    const role = await q.query(`SELECT 1 FROM pg_roles WHERE rolname = 'sigmapi_tenant'`);
    if (role.length) await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON push_subscriptions, system_secrets TO sigmapi_tenant`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS system_secrets`);
    await q.query(`DROP TABLE IF EXISTS push_subscriptions`);
  }
}

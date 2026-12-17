import { MigrationInterface, QueryRunner } from 'typeorm';

const POLICY = `(coalesce(current_setting('app.tenant_id', true), '') = ''
  OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;

/**
 * Padrão de consumo aprendido por dispositivo e a regra padrão "Consumo fora do padrão"
 * (métrica calculada pattern_score) para cada empresa.
 */
export class DevicePatterns1766300000000 implements MigrationInterface {
  name = 'DevicePatterns1766300000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE device_patterns (
        device_id uuid PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
        tenant_id uuid NOT NULL DEFAULT (nullif(current_setting('app.tenant_id', true), ''))::uuid REFERENCES tenants(id) ON DELETE CASCADE,
        kind varchar(20) NOT NULL,
        unit varchar(20) NOT NULL,
        status varchar(20) NOT NULL,
        valid_days int NOT NULL DEFAULT 0,
        adapted_since date,
        profile jsonb NOT NULL,
        learned_at timestamptz NOT NULL,
        evaluation jsonb
      )`);
    await q.query(`CREATE INDEX idx_device_patterns_tenant ON device_patterns (tenant_id)`);
    await q.query(`ALTER TABLE device_patterns ENABLE ROW LEVEL SECURITY`);
    await q.query(`CREATE POLICY tenant_isolation ON device_patterns USING ${POLICY} WITH CHECK ${POLICY}`);
    const role = await q.query(`SELECT 1 FROM pg_roles WHERE rolname = 'sigmapi_tenant'`);
    if (role.length) await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON device_patterns TO sigmapi_tenant`);

    await q.query(`
      INSERT INTO alert_rules (tenant_id, name, metric, condition, threshold, severity, auto_resolve, notify, enabled)
      SELECT id, 'Consumo fora do padrão do dispositivo', 'pattern_score', 'gte', 2, 'warning', true, '{}'::jsonb, true FROM tenants`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DELETE FROM alert_rules WHERE metric = 'pattern_score'`);
    await q.query(`DROP TABLE IF EXISTS device_patterns`);
  }
}

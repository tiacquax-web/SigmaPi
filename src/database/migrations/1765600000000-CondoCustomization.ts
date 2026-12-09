import { MigrationInterface, QueryRunner } from 'typeorm';

/** Regras e alertas por condomínio, ajustes do condomínio e de cada medidor. */
export class CondoCustomization1765600000000 implements MigrationInterface {
  name = 'CondoCustomization1765600000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE alert_rules ADD COLUMN condominium_id uuid REFERENCES condominiums(id) ON DELETE CASCADE`);
    await q.query(`ALTER TABLE alerts ALTER COLUMN device_id DROP NOT NULL`);
    await q.query(`ALTER TABLE alerts ADD COLUMN condominium_id uuid REFERENCES condominiums(id) ON DELETE CASCADE`);
    await q.query(`CREATE INDEX idx_alerts_condo_status ON alerts (condominium_id, status) WHERE condominium_id IS NOT NULL`);
    await q.query(`ALTER TABLE condominiums ADD COLUMN settings jsonb NOT NULL DEFAULT '{}'`);
    await q.query(`ALTER TABLE meters ADD COLUMN settings jsonb NOT NULL DEFAULT '{}'`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE meters DROP COLUMN settings`);
    await q.query(`ALTER TABLE condominiums DROP COLUMN settings`);
    await q.query(`DROP INDEX IF EXISTS idx_alerts_condo_status`);
    await q.query(`ALTER TABLE alerts DROP COLUMN condominium_id`);
    await q.query(`DELETE FROM alerts WHERE device_id IS NULL`);
    await q.query(`ALTER TABLE alerts ALTER COLUMN device_id SET NOT NULL`);
    await q.query(`ALTER TABLE alert_rules DROP COLUMN condominium_id`);
  }
}

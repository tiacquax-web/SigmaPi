import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Prazo mínimo de 30 dias e limpeza ligada na GroupLink com esse prazo, como a responsável pela
 * plataforma pediu em 22/12/2026. As outras integrações continuam guardando tudo.
 */
export class GrouplinkRetention1767000000000 implements MigrationInterface {
  name = 'GrouplinkRetention1767000000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE reading_retention DROP CONSTRAINT IF EXISTS reading_retention_raw_days_check`);
    await q.query(`ALTER TABLE reading_retention ADD CONSTRAINT reading_retention_raw_days_check CHECK (raw_days BETWEEN 30 AND 3650)`);
    await q.query(`
      INSERT INTO reading_retention (connection_id, tenant_id, enabled, raw_days)
      SELECT id, tenant_id, true, 30 FROM provider_connections WHERE provider_code = 'grouplink'
      ON CONFLICT (connection_id) DO UPDATE SET enabled = true, raw_days = 30, updated_at = now()`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`UPDATE reading_retention r SET enabled = false FROM provider_connections c WHERE c.id = r.connection_id AND c.provider_code = 'grouplink'`);
    await q.query(`UPDATE reading_retention SET raw_days = 60 WHERE raw_days < 60`);
    await q.query(`ALTER TABLE reading_retention DROP CONSTRAINT reading_retention_raw_days_check`);
    await q.query(`ALTER TABLE reading_retention ADD CONSTRAINT reading_retention_raw_days_check CHECK (raw_days BETWEEN 60 AND 3650)`);
  }
}

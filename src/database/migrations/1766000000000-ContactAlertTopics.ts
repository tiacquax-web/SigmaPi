import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Responsáveis do condomínio: quais alertas cada um recebe na hora
 * (all = todos; reservoirs = só reservatórios, ex.: zelador; meters = só consumo e medidores).
 */
export class ContactAlertTopics1766000000000 implements MigrationInterface {
  name = 'ContactAlertTopics1766000000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE condo_contacts ADD COLUMN IF NOT EXISTS alert_topics varchar(20) NOT NULL DEFAULT 'all'`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE condo_contacts DROP COLUMN IF EXISTS alert_topics`);
  }
}

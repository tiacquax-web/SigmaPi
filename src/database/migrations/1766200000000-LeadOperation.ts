import { MigrationInterface, QueryRunner } from 'typeorm';

/** Pedido de orçamento das empresas de medição: condomínios atendidos e como medem hoje. */
export class LeadOperation1766200000000 implements MigrationInterface {
  name = 'LeadOperation1766200000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS condominiums int`);
    await q.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS measurement_types text[] NOT NULL DEFAULT '{}'`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE leads DROP COLUMN IF EXISTS measurement_types`);
    await q.query(`ALTER TABLE leads DROP COLUMN IF EXISTS condominiums`);
  }
}

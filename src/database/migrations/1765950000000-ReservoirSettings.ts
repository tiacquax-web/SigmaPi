import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Reservatórios: ajustes por reservatório (faixas crítica e de transbordo, reserva de incêndio,
 * desenho, sincronização com o provedor), a origem do cadastro e os dados ao vivo do provedor
 * (nível, tendência, consumo do dia na Metam).
 */
export class ReservoirSettings1765950000000 implements MigrationInterface {
  name = 'ReservoirSettings1765950000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE reservoirs ADD COLUMN IF NOT EXISTS settings jsonb NOT NULL DEFAULT '{}'::jsonb`);
    await q.query(`ALTER TABLE reservoirs ADD COLUMN IF NOT EXISTS source varchar(30)`);
    await q.query(`ALTER TABLE reservoirs ADD COLUMN IF NOT EXISTS provider_data jsonb`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE reservoirs DROP COLUMN IF EXISTS provider_data`);
    await q.query(`ALTER TABLE reservoirs DROP COLUMN IF EXISTS source`);
    await q.query(`ALTER TABLE reservoirs DROP COLUMN IF EXISTS settings`);
  }
}

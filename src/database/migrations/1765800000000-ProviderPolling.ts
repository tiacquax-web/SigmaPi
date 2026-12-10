import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Coleta por API com limites (TIM/SPC Manager): próxima coleta permitida, falhas seguidas
 * (espera crescente) e o status de saúde informado pelo provedor.
 */
export class ProviderPolling1765800000000 implements MigrationInterface {
  name = 'ProviderPolling1765800000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE provider_connections ADD COLUMN next_sync_at timestamptz`);
    await q.query(`ALTER TABLE provider_connections ADD COLUMN failure_count int NOT NULL DEFAULT 0`);
    await q.query(`ALTER TABLE provider_connections ADD COLUMN health jsonb`);
    // Conexões da TIM criadas antes desta versão usavam o esqueleto HTTP genérico.
    await q.query(`UPDATE provider_connections SET settings = settings - 'fieldMap' - 'devicesPath' - 'readingsPath' WHERE provider_code = 'tim'`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE provider_connections DROP COLUMN IF EXISTS health`);
    await q.query(`ALTER TABLE provider_connections DROP COLUMN IF EXISTS failure_count`);
    await q.query(`ALTER TABLE provider_connections DROP COLUMN IF EXISTS next_sync_at`);
  }
}

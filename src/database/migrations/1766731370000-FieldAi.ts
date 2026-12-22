import { MigrationInterface, QueryRunner } from 'typeorm';

/** Leitura da foto por IA: resultado e fila de processamento em cada leitura de campo. */
export class FieldAi1766731370000 implements MigrationInterface {
  name = 'FieldAi1766731370000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE field_readings
        ADD COLUMN ai_status varchar(20),
        ADD COLUMN ai_attempts int NOT NULL DEFAULT 0,
        ADD COLUMN ai_at timestamptz,
        ADD COLUMN ai jsonb`);
    await q.query(`CREATE INDEX idx_field_readings_ai ON field_readings (received_at) WHERE ai_status IN ('pending', 'running')`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS idx_field_readings_ai`);
    await q.query(`ALTER TABLE field_readings DROP COLUMN ai_status, DROP COLUMN ai_attempts, DROP COLUMN ai_at, DROP COLUMN ai`);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

/** Integração Batch (controle de arquivos) e alarmes enviados pelos provedores. */
export class BatchAndProviderAlarms1765290000000 implements MigrationInterface {
  name = 'BatchAndProviderAlarms1765290000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE ingested_files (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        connection_id uuid NOT NULL REFERENCES provider_connections(id) ON DELETE CASCADE,
        file_key varchar(1024) NOT NULL,
        etag varchar(200) NOT NULL,
        kind varchar(20) NOT NULL,
        rows int NOT NULL DEFAULT 0,
        readings_inserted int NOT NULL DEFAULT 0,
        alarms int NOT NULL DEFAULT 0,
        error text,
        processed_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (connection_id, file_key)
      )`);
    await q.query(`ALTER TABLE alerts ADD COLUMN source varchar(20) NOT NULL DEFAULT 'rule'`);
    await q.query(`ALTER TABLE alerts ADD COLUMN code varchar(50)`);
    await q.query(`CREATE INDEX idx_alerts_device_code_status ON alerts (device_id, code, status)`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS idx_alerts_device_code_status`);
    await q.query(`ALTER TABLE alerts DROP COLUMN IF EXISTS code`);
    await q.query(`ALTER TABLE alerts DROP COLUMN IF EXISTS source`);
    await q.query(`DROP TABLE IF EXISTS ingested_files`);
  }
}

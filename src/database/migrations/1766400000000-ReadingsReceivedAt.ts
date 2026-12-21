import { MigrationInterface, QueryRunner } from 'typeorm';

/** Índice para o painel "Ao vivo" (leituras na ordem em que chegaram). */
export class ReadingsReceivedAt1766400000000 implements MigrationInterface {
  name = 'ReadingsReceivedAt1766400000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE INDEX IF NOT EXISTS idx_readings_received_at ON readings (received_at DESC)`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS idx_readings_received_at`);
  }
}

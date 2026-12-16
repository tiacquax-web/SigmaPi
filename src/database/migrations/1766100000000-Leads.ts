import { MigrationInterface, QueryRunner } from 'typeorm';

/** Pedidos de orçamento do site institucional (da plataforma, sem tenant_id/RLS). */
export class Leads1766100000000 implements MigrationInterface {
  name = 'Leads1766100000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS leads (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name varchar(120) NOT NULL,
        email varchar(160) NOT NULL,
        phone varchar(40),
        company varchar(160),
        profile varchar(30) NOT NULL DEFAULT 'outro',
        city varchar(80),
        units int,
        utilities text[] NOT NULL DEFAULT '{}',
        message text,
        source varchar(120),
        status varchar(20) NOT NULL DEFAULT 'novo',
        notes text,
        ip varchar(64),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX IF NOT EXISTS leads_created_idx ON leads (created_at DESC)`);
    await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON leads TO sigmapi_tenant`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS leads`);
  }
}

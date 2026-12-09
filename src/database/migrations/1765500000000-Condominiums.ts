import { MigrationInterface, QueryRunner } from 'typeorm';

/** Condomínios, unidades, responsáveis e histórico de avisos. */
export class Condominiums1765500000000 implements MigrationInterface {
  name = 'Condominiums1765500000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE condominiums (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name varchar(200) NOT NULL,
        external_code varchar(100),
        document varchar(30),
        address varchar(300),
        city varchar(120),
        group_name varchar(150),
        billing_day int NOT NULL DEFAULT 1,
        unit_notifications varchar(20) NOT NULL DEFAULT 'webhook',
        digest_enabled boolean NOT NULL DEFAULT true,
        notes text,
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`
      CREATE TABLE condo_contacts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        condominium_id uuid NOT NULL REFERENCES condominiums(id) ON DELETE CASCADE,
        name varchar(150) NOT NULL,
        role varchar(30) NOT NULL DEFAULT 'sindico',
        email varchar(200),
        phone varchar(30),
        notify_alerts boolean NOT NULL DEFAULT true,
        notify_digest boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX idx_condo_contacts_condo ON condo_contacts (condominium_id)`);
    await q.query(`
      CREATE TABLE units (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        condominium_id uuid NOT NULL REFERENCES condominiums(id) ON DELETE CASCADE,
        block varchar(50) NOT NULL DEFAULT '',
        number varchar(50) NOT NULL,
        external_code varchar(100),
        responsible_name varchar(150),
        email varchar(200),
        phone varchar(30),
        notify_alerts boolean NOT NULL DEFAULT true,
        notes text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE UNIQUE INDEX idx_units_condo_block_number ON units (condominium_id, block, number)`);
    await q.query(`ALTER TABLE meters ADD COLUMN unit_id uuid REFERENCES units(id) ON DELETE SET NULL`);
    await q.query(`CREATE INDEX idx_meters_unit ON meters (unit_id)`);
    await q.query(`ALTER TABLE reservoirs ADD COLUMN condominium_id uuid REFERENCES condominiums(id) ON DELETE SET NULL`);
    await q.query(`ALTER TABLE users ADD COLUMN condominium_id uuid REFERENCES condominiums(id) ON DELETE CASCADE`);
    await q.query(`
      CREATE TABLE notification_log (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        channel varchar(20) NOT NULL,
        kind varchar(60) NOT NULL,
        recipient varchar(500) NOT NULL,
        recipient_name varchar(150),
        subject varchar(300) NOT NULL,
        status varchar(20) NOT NULL,
        detail text,
        condominium_id uuid REFERENCES condominiums(id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX idx_notification_log_condo ON notification_log (condominium_id, created_at)`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE notification_log`);
    await q.query(`ALTER TABLE users DROP COLUMN condominium_id`);
    await q.query(`ALTER TABLE reservoirs DROP COLUMN condominium_id`);
    await q.query(`ALTER TABLE meters DROP COLUMN unit_id`);
    await q.query(`DROP TABLE units`);
    await q.query(`DROP TABLE condo_contacts`);
    await q.query(`DROP TABLE condominiums`);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

/** Usuários do painel web (login com perfis). */
export class Users1765400000000 implements MigrationInterface {
  name = 'Users1765400000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email varchar(200) NOT NULL UNIQUE,
        name varchar(150) NOT NULL,
        password_hash varchar(200) NOT NULL,
        role varchar(20) NOT NULL DEFAULT 'viewer',
        active boolean NOT NULL DEFAULT true,
        last_login_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE users`);
  }
}

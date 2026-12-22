import { MigrationInterface, QueryRunner } from 'typeorm';

const POLICY = `(coalesce(current_setting('app.tenant_id', true), '') = ''
  OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;

/**
 * Área do morador: quem mora (ou morou) em cada unidade e desde quando até quando. O período é o que
 * limita o que a pessoa vê: quem se muda perde o que vier depois, quem chega não vê o de antes.
 */
export class Residents1766800000000 implements MigrationInterface {
  name = 'Residents1766800000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE unit_residents (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL DEFAULT (nullif(current_setting('app.tenant_id', true), ''))::uuid REFERENCES tenants(id) ON DELETE CASCADE,
        unit_id uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
        user_id uuid REFERENCES users(id) ON DELETE CASCADE,
        name varchar(150),
        email varchar(200),
        phone varchar(30),
        starts_at timestamptz NOT NULL,
        ends_at timestamptz,
        invite_hash varchar(64) UNIQUE,
        invite_expires_at timestamptz,
        accepted_at timestamptz,
        goals jsonb NOT NULL DEFAULT '{}',
        goal_notices jsonb NOT NULL DEFAULT '{}',
        created_at timestamptz NOT NULL DEFAULT now(),
        CHECK (ends_at IS NULL OR ends_at >= starts_at)
      )`);
    await q.query(`CREATE INDEX idx_unit_residents_tenant ON unit_residents (tenant_id)`);
    await q.query(`CREATE INDEX idx_unit_residents_unit ON unit_residents (unit_id, starts_at)`);
    await q.query(`CREATE INDEX idx_unit_residents_user ON unit_residents (user_id) WHERE user_id IS NOT NULL`);
    await q.query(`ALTER TABLE unit_residents ENABLE ROW LEVEL SECURITY`);
    await q.query(`CREATE POLICY tenant_isolation ON unit_residents USING ${POLICY} WITH CHECK ${POLICY}`);
    await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON unit_residents TO sigmapi_tenant`);
    await q.query(`SELECT audit_attach('unit_residents', 'resident', ARRAY['user_id', 'invite_hash', 'invite_expires_at', 'accepted_at', 'goals', 'goal_notices'])`);
  }

  async down(q: QueryRunner): Promise<void> {
    // Sem a tabela de moradores, estas contas não têm mais nada para abrir.
    await q.query(`UPDATE users SET active = false WHERE access_scope = 'unit'`);
    await q.query(`DROP TABLE unit_residents`);
  }
}

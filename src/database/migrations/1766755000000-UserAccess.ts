import { MigrationInterface, QueryRunner } from 'typeorm';

const POLICY = `(coalesce(current_setting('app.tenant_id', true), '') = ''
  OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;

/**
 * Alcance do usuário (empresa, vários condomínios ou, no futuro, a própria unidade) no lugar do
 * condomínio único, e pedidos de redefinição de senha.
 */
export class UserAccess1766755000000 implements MigrationInterface {
  name = 'UserAccess1766755000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE users ADD COLUMN access_scope varchar(20) NOT NULL DEFAULT 'company' CHECK (access_scope IN ('company', 'condominiums', 'unit'))`);
    await q.query(`ALTER TABLE users ADD COLUMN sessions_valid_from timestamptz`);
    await q.query(`
      CREATE TABLE user_access (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL DEFAULT (nullif(current_setting('app.tenant_id', true), ''))::uuid REFERENCES tenants(id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        condominium_id uuid NOT NULL REFERENCES condominiums(id) ON DELETE CASCADE,
        unit_id uuid REFERENCES units(id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE UNIQUE INDEX idx_user_access_unique ON user_access (user_id, condominium_id, coalesce(unit_id, '00000000-0000-0000-0000-000000000000'))`);
    await q.query(`CREATE INDEX idx_user_access_condo ON user_access (condominium_id)`);
    // Mantém o acesso de quem já era restrito a um condomínio.
    await q.query(`UPDATE users SET access_scope = 'condominiums' WHERE condominium_id IS NOT NULL`);
    await q.query(`INSERT INTO user_access (tenant_id, user_id, condominium_id) SELECT tenant_id, id, condominium_id FROM users WHERE condominium_id IS NOT NULL`);
    // A coluna antiga apagava o usuário junto com o condomínio; agora ele só perde aquele vínculo.
    await q.query(`ALTER TABLE users DROP COLUMN condominium_id`);

    await q.query(`
      CREATE TABLE password_resets (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL DEFAULT (nullif(current_setting('app.tenant_id', true), ''))::uuid REFERENCES tenants(id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash varchar(64) NOT NULL UNIQUE,
        expires_at timestamptz NOT NULL,
        used_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX idx_password_resets_user ON password_resets (user_id, created_at)`);

    for (const t of ['user_access', 'password_resets']) {
      await q.query(`CREATE INDEX idx_${t}_tenant ON ${t} (tenant_id)`);
      await q.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
      await q.query(`CREATE POLICY tenant_isolation ON ${t} USING ${POLICY} WITH CHECK ${POLICY}`);
      await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${t} TO sigmapi_tenant`);
    }
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE password_resets`);
    await q.query(`ALTER TABLE users ADD COLUMN condominium_id uuid REFERENCES condominiums(id) ON DELETE CASCADE`);
    await q.query(`UPDATE users u SET condominium_id = (SELECT a.condominium_id FROM user_access a WHERE a.user_id = u.id ORDER BY a.id LIMIT 1) WHERE access_scope <> 'company'`);
    // Restrito sem condomínio viraria acesso total na versão antiga.
    await q.query(`UPDATE users SET active = false WHERE access_scope <> 'company' AND condominium_id IS NULL`);
    await q.query(`DROP TABLE user_access`);
    await q.query(`ALTER TABLE users DROP COLUMN sessions_valid_from`);
    await q.query(`ALTER TABLE users DROP COLUMN access_scope`);
  }
}

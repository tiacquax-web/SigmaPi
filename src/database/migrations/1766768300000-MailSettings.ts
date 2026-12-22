import { MigrationInterface, QueryRunner } from 'typeorm';

const POLICY = `(coalesce(current_setting('app.tenant_id', true), '') = ''
  OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;

/** Por onde saem os e-mails de cada empresa: o do SigmaPi, o domínio dela ou o servidor dela. */
export class MailSettings1766768300000 implements MigrationInterface {
  name = 'MailSettings1766768300000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE tenant_mail_settings (
        tenant_id uuid PRIMARY KEY DEFAULT (nullif(current_setting('app.tenant_id', true), ''))::uuid REFERENCES tenants(id) ON DELETE CASCADE,
        mode varchar(20) NOT NULL DEFAULT 'platform' CHECK (mode IN ('platform', 'domain', 'smtp')),
        smtp_host varchar(253),
        smtp_port int,
        smtp_user varchar(254),
        smtp_password text,
        smtp_from varchar(254),
        domain_from varchar(254),
        domain_name varchar(253),
        domain_id varchar(100),
        domain_status varchar(40),
        domain_records jsonb NOT NULL DEFAULT '[]',
        provider_api_key text,
        last_error text,
        last_error_at timestamptz,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    // Um domínio só pode ser de uma empresa.
    await q.query(`CREATE UNIQUE INDEX uq_tenant_mail_domain ON tenant_mail_settings (domain_name) WHERE domain_name IS NOT NULL`);
    await q.query(`ALTER TABLE tenant_mail_settings ENABLE ROW LEVEL SECURITY`);
    await q.query(`CREATE POLICY tenant_isolation ON tenant_mail_settings USING ${POLICY} WITH CHECK ${POLICY}`);
    const role = await q.query(`SELECT 1 FROM pg_roles WHERE rolname = 'sigmapi_tenant'`);
    if (role.length) await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_mail_settings TO sigmapi_tenant`);
    await q.query(`SELECT audit_attach('tenant_mail_settings', 'mail_settings', ARRAY['last_error', 'last_error_at', 'domain_id', 'domain_status', 'domain_records'])`);
    // O remetente deixou de ser um campo solto da marca: agora só vale endereço comprovado.
    await q.query(`UPDATE tenants SET branding = branding - 'emailFrom' WHERE branding ? 'emailFrom'`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE tenant_mail_settings`);
  }
}

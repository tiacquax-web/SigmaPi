import { MigrationInterface, QueryRunner } from 'typeorm';

const POLICY = `(coalesce(current_setting('app.tenant_id', true), '') = ''
  OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;
const TENANT = `tenant_id uuid NOT NULL DEFAULT (nullif(current_setting('app.tenant_id', true), ''))::uuid REFERENCES tenants(id) ON DELETE CASCADE`;
const TABLES = ['billing_tariffs', 'billing_configs', 'billing_unit_settings', 'billing_templates', 'billing_cycles', 'billing_lines'];

/**
 * Cobrança individual: tarifas com data de início, regras por condomínio, fechamento do ciclo,
 * linha de cada unidade e modelo da filipeta/planilha/arquivo da administradora.
 */
export class Billing1766755200000 implements MigrationInterface {
  name = 'Billing1766755200000';

  async up(q: QueryRunner): Promise<void> {
    // versions: [{ validFrom: 'AAAA-MM-DD', definition: {...} }]
    await q.query(`
      CREATE TABLE billing_tariffs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        ${TENANT},
        condominium_id uuid REFERENCES condominiums(id) ON DELETE CASCADE,
        name varchar(120) NOT NULL,
        utility varchar(20) NOT NULL,
        kind varchar(20) NOT NULL,
        versions jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`
      CREATE TABLE billing_configs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        ${TENANT},
        condominium_id uuid NOT NULL REFERENCES condominiums(id) ON DELETE CASCADE,
        utility varchar(20) NOT NULL,
        tariff_id uuid REFERENCES billing_tariffs(id) ON DELETE RESTRICT,
        settings jsonb NOT NULL DEFAULT '{}',
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (condominium_id, utility)
      )`);
    await q.query(`
      CREATE TABLE billing_unit_settings (
        unit_id uuid PRIMARY KEY REFERENCES units(id) ON DELETE CASCADE,
        ${TENANT},
        common_area boolean NOT NULL DEFAULT false,
        ideal_fraction double precision
      )`);
    // condominium_id nulo = modelo padrão da empresa.
    await q.query(`
      CREATE TABLE billing_templates (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        ${TENANT},
        condominium_id uuid REFERENCES condominiums(id) ON DELETE CASCADE,
        settings jsonb NOT NULL DEFAULT '{}',
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE UNIQUE INDEX idx_billing_templates_condo ON billing_templates (condominium_id) WHERE condominium_id IS NOT NULL`);
    await q.query(`CREATE UNIQUE INDEX idx_billing_templates_company ON billing_templates (tenant_id) WHERE condominium_id IS NULL`);
    await q.query(`
      CREATE TABLE billing_cycles (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        ${TENANT},
        condominium_id uuid NOT NULL REFERENCES condominiums(id) ON DELETE CASCADE,
        utility varchar(20) NOT NULL,
        reference char(7) NOT NULL,
        period_from timestamptz NOT NULL,
        period_to timestamptz NOT NULL,
        due_date date,
        status varchar(10) NOT NULL DEFAULT 'aberto',
        bill jsonb NOT NULL DEFAULT '{}',
        snapshot jsonb NOT NULL DEFAULT '{}',
        totals jsonb NOT NULL DEFAULT '{}',
        errors jsonb NOT NULL DEFAULT '[]',
        history jsonb NOT NULL DEFAULT '[]',
        revision int NOT NULL DEFAULT 0,
        closed_at timestamptz,
        closed_by varchar(150),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (condominium_id, utility, reference),
        CHECK (period_to > period_from)
      )`);
    // Dados da unidade ficam copiados na linha: o fechamento não muda se o cadastro mudar depois.
    await q.query(`
      CREATE TABLE billing_lines (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        ${TENANT},
        cycle_id uuid NOT NULL REFERENCES billing_cycles(id) ON DELETE CASCADE,
        unit_id uuid NOT NULL,
        unit jsonb NOT NULL,
        meters jsonb NOT NULL DEFAULT '[]',
        overrides jsonb NOT NULL DEFAULT '{}',
        adjustment jsonb,
        consumption double precision,
        amounts jsonb NOT NULL DEFAULT '{}',
        total numeric(14,2) NOT NULL DEFAULT 0,
        email_status varchar(10),
        email_to varchar(200),
        email_detail text,
        email_at timestamptz,
        UNIQUE (cycle_id, unit_id)
      )`);
    await q.query(`CREATE INDEX idx_billing_lines_unit ON billing_lines (unit_id)`);
    const role = await q.query(`SELECT 1 FROM pg_roles WHERE rolname = 'sigmapi_tenant'`);
    for (const t of TABLES) {
      await q.query(`CREATE INDEX idx_${t}_tenant ON ${t} (tenant_id)`);
      await q.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
      await q.query(`CREATE POLICY tenant_isolation ON ${t} USING ${POLICY} WITH CHECK ${POLICY}`);
      if (role.length) await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${t} TO sigmapi_tenant`);
    }
    // Ciclos e linhas ficam de fora: o cálculo regrava tudo; as ações são registradas pelas rotas (@Audit).
    await q.query(`SELECT audit_attach('billing_tariffs', 'billing_tariff'), audit_attach('billing_configs', 'billing_config', ARRAY['tariff_id']),
      audit_attach('billing_unit_settings', 'billing_unit'), audit_attach('billing_templates', 'billing_template')`);
  }

  async down(q: QueryRunner): Promise<void> {
    for (const t of [...TABLES].reverse()) await q.query(`DROP TABLE IF EXISTS ${t}`);
  }
}

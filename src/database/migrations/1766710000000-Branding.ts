import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Personalização por empresa e por condomínio:
 * - tenants.profile: dados cadastrais e contatos da empresa contratante;
 * - condominiums.branding / profile: marca, dados e contatos do condomínio. Vazio = usa os da empresa.
 * CNPJ, endereço e cidade do condomínio continuam nas colunas que já existiam.
 */
export class Branding1766710000000 implements MigrationInterface {
  name = 'Branding1766710000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS profile jsonb NOT NULL DEFAULT '{}'`);
    await q.query(`ALTER TABLE condominiums ADD COLUMN IF NOT EXISTS branding jsonb NOT NULL DEFAULT '{}'`);
    await q.query(`ALTER TABLE condominiums ADD COLUMN IF NOT EXISTS profile jsonb NOT NULL DEFAULT '{}'`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE condominiums DROP COLUMN IF EXISTS profile`);
    await q.query(`ALTER TABLE condominiums DROP COLUMN IF EXISTS branding`);
    await q.query(`ALTER TABLE tenants DROP COLUMN IF EXISTS profile`);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tipo de medição fixo por condomínio (ex.: East Side Méier = gás).
 *
 * Com condominiums.meter_utility preenchido, todo medidor ligado a uma unidade do condomínio
 * fica com esse tipo, venha de onde vier a gravação (planilha, "Adicionar dispositivos",
 * edição do medidor, vínculo na unidade): um gatilho no banco garante isso. Antes, a troca em
 * lote mudava só os medidores daquele momento, e importações seguintes voltavam a "água".
 */
export class CondoMeterUtility1766500000000 implements MigrationInterface {
  name = 'CondoMeterUtility1766500000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE condominiums ADD COLUMN IF NOT EXISTS meter_utility varchar(20) NULL`);
    await q.query(`
      CREATE OR REPLACE FUNCTION meters_condo_utility() RETURNS trigger AS $$
      DECLARE fixed text;
      BEGIN
        IF NEW.unit_id IS NOT NULL THEN
          SELECT c.meter_utility INTO fixed
            FROM units u JOIN condominiums c ON c.id = u.condominium_id
           WHERE u.id = NEW.unit_id;
          IF fixed IS NOT NULL THEN
            NEW.utility := fixed;
            NEW.unit := CASE WHEN fixed = 'energy' THEN 'kWh' ELSE 'm3' END;
          END IF;
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await q.query(`DROP TRIGGER IF EXISTS trg_meters_condo_utility ON meters`);
    await q.query(`
      CREATE TRIGGER trg_meters_condo_utility BEFORE INSERT OR UPDATE ON meters
      FOR EACH ROW EXECUTE FUNCTION meters_condo_utility()`);

    // Todos os medidores do East Side Méier (GroupLink, HRM) são de gás.
    await q.query(`
      UPDATE condominiums SET meter_utility = 'gas'
       WHERE meter_utility IS NULL
         AND translate(lower(name), 'áàâãéêíóôõúç', 'aaaaeeiooouc') LIKE '%east side meier%'`);
    // Aplica o tipo fixo aos medidores que já existem (o gatilho acerta utility e unit).
    await q.query(`
      UPDATE meters m SET utility = c.meter_utility
        FROM units u JOIN condominiums c ON c.id = u.condominium_id
       WHERE m.unit_id = u.id AND c.meter_utility IS NOT NULL
         AND (m.utility <> c.meter_utility OR m.unit <> CASE WHEN c.meter_utility = 'energy' THEN 'kWh' ELSE 'm3' END)`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER IF EXISTS trg_meters_condo_utility ON meters`);
    await q.query(`DROP FUNCTION IF EXISTS meters_condo_utility()`);
    await q.query(`ALTER TABLE condominiums DROP COLUMN IF EXISTS meter_utility`);
  }
}

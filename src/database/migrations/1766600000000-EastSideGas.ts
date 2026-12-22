import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Reforço da 1766500000000: o nome do East Side Méier pode estar gravado com maiúsculas
 * acentuadas, sem acento ou com espaços diferentes, e há medidores do condomínio ainda sem
 * unidade (só com group_name). Marca o condomínio como gás e corrige esses medidores também.
 */
export class EastSideGas1766600000000 implements MigrationInterface {
  name = 'EastSideGas1766600000000';

  async up(q: QueryRunner): Promise<void> {
    const match = (col: string) => `${col} ~* 'east[^a-z]*side[^a-z]*m.{1,2}ier'`;
    await q.query(`UPDATE condominiums SET meter_utility = 'gas' WHERE meter_utility IS NULL AND ${match('name')}`);
    await q.query(`
      UPDATE meters m SET utility = c.meter_utility
        FROM units u JOIN condominiums c ON c.id = u.condominium_id
       WHERE m.unit_id = u.id AND c.meter_utility IS NOT NULL AND m.utility <> c.meter_utility`);
    await q.query(`UPDATE meters SET utility = 'gas', unit = 'm3' WHERE unit_id IS NULL AND ${match('group_name')} AND utility <> 'gas'`);
  }

  async down(): Promise<void> {
    // Só dados: nada a desfazer.
  }
}

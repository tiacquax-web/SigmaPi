import { describe, expect, it } from 'vitest';
import { rateioChecks } from './rateioCheck';
import type { CondoConsumptionRow } from './types';

const row = (unidade: string, consumo: number | null, situacao: CondoConsumptionRow['situacao'] = 'ok'): CondoConsumptionRow => ({
  unitId: unidade,
  meterId: `m-${unidade}`,
  bloco: '',
  unidade,
  codigo_unidade: null,
  responsavel: null,
  medidor: `M${unidade}`,
  tipo: 'gas',
  leitura_inicial: 0,
  data_leitura_inicial: null,
  leitura_final: consumo,
  data_leitura_final: null,
  consumo,
  unidade_medida: 'm3',
  situacao,
  participacao_pct: null,
  medidor_geral: false,
});

describe('rateioChecks', () => {
  it('medidor geral não é apontado como consumo alto nem muda a comparação', () => {
    const rows = ['1', '2', '3', '4', '5'].map((u) => row(u, 2));
    expect(rateioChecks([...rows, { ...row('Geral', 500), medidor_geral: true }])).toEqual([]);
    expect(rateioChecks([{ ...row('Geral', null, 'sem_leituras'), medidor_geral: true }])).toHaveLength(1);
  });

  it('lista sem leituras, virada e consumo fora do padrão', () => {
    const rows = [row('101', 5), row('102', 6), row('103', 4), row('104', 5), row('105', 7), row('106', 9000), row('107', null, 'sem_leituras'), row('108', -3, 'virada')];
    const r = rateioChecks(rows);
    expect(r.map((x) => [x.row.unidade, x.issue])).toEqual([
      ['106', 'fora_do_padrao'],
      ['108', 'virada'],
      ['107', 'sem_leituras'],
    ]);
  });

  it('não marca fora do padrão com poucos medidores para comparar', () => {
    expect(rateioChecks([row('1', 1), row('2', 100)])).toEqual([]);
  });

  it('ordena unidades pelo número', () => {
    const r = rateioChecks([row('1010', null, 'sem_leituras'), row('203', null, 'sem_leituras'), row('31', null, 'sem_leituras')]);
    expect(r.map((x) => x.row.unidade)).toEqual(['31', '203', '1010']);
  });
});

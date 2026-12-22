import type { CondoConsumptionRow } from './types';

export type RateioIssue = 'sem_leituras' | 'virada' | 'fora_do_padrao';

export const rateioIssueLabel: Record<RateioIssue, string> = {
  sem_leituras: 'Sem leituras',
  virada: 'Leitura final menor que a inicial',
  fora_do_padrao: 'Consumo muito acima dos outros',
};

export const rateioIssueHelp: Record<RateioIssue, string> = {
  sem_leituras: 'O medidor não mandou nenhuma leitura no período. Confira se está vinculado ao dispositivo certo ou informe as leituras à mão.',
  virada: 'A leitura final ficou menor que a inicial (troca não registrada, virada ou leitura inicial errada). Registre a troca em "Trocar medidor" ou corrija a leitura inicial antes do rateio.',
  fora_do_padrao: 'O consumo está muitas vezes acima do consumo típico das outras unidades. Normalmente é leitura inicial zerada ou com casas decimais erradas.',
};

export interface RateioCheckItem {
  row: CondoConsumptionRow;
  issue: RateioIssue;
}

/** Quantas vezes acima da mediana o consumo precisa estar para ser marcado. */
export const OUTLIER_FACTOR = 10;

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Lista o que precisa ser conferido antes do rateio: medidores sem leitura,
 * com leitura final menor que a inicial e com consumo muito acima do típico
 * (comparado só com medidores do mesmo tipo e mesma unidade de medida).
 */
export function rateioChecks(rows: CondoConsumptionRow[]): RateioCheckItem[] {
  const groups = new Map<string, number[]>();
  for (const r of rows) {
    if (r.medidor_geral || r.consumo === null || r.consumo <= 0 || r.situacao === 'virada' || r.situacao === 'sem_leituras') continue;
    const k = `${r.tipo}|${r.unidade_medida}`;
    groups.set(k, [...(groups.get(k) ?? []), r.consumo]);
  }
  const medians = new Map([...groups].map(([k, v]) => [k, { median: median(v), n: v.length }]));

  const out: RateioCheckItem[] = [];
  for (const row of rows) {
    if (row.situacao === 'sem_leituras' || row.situacao === 'virada') {
      out.push({ row, issue: row.situacao });
      continue;
    }
    // O medidor geral soma o prédio todo, então é sempre muito maior que uma unidade.
    if (row.medidor_geral) continue;
    const g = medians.get(`${row.tipo}|${row.unidade_medida}`);
    // Precisa de alguns medidores para comparar, senão qualquer coisa vira "fora do padrão".
    if (g && g.n >= 5 && g.median > 0 && row.consumo !== null && row.consumo > g.median * OUTLIER_FACTOR) {
      out.push({ row, issue: 'fora_do_padrao' });
    }
  }
  const order: Record<RateioIssue, number> = { fora_do_padrao: 0, virada: 1, sem_leituras: 2 };
  return out.sort((a, b) => order[a.issue] - order[b.issue] || unitName(a.row).localeCompare(unitName(b.row), 'pt-BR', { numeric: true }));
}

export const unitName = (r: Pick<CondoConsumptionRow, 'bloco' | 'unidade'>) => (r.bloco ? `${r.bloco} · ${r.unidade}` : r.unidade);

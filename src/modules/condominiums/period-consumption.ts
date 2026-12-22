/** Cálculo de consumo de um medidor entre duas leituras do totalizador. */
export interface ReadingPoint {
  time: Date;
  value: number;
}

export type PeriodStatus = 'ok' | 'parcial' | 'sem_leituras' | 'virada';

export interface PeriodConsumption {
  initial: ReadingPoint | null;
  final: ReadingPoint | null;
  consumption: number | null;
  status: PeriodStatus;
}

/**
 * - `ok`: leitura inicial no começo do período e final no fim.
 * - `parcial`: a primeira leitura disponível é posterior ao início (medidor instalado no meio do período).
 * - `virada`: totalizador menor no fim (troca ou virada do medidor); consumo fica nulo para conferência.
 */
export function periodConsumption(
  initial: ReadingPoint | null,
  final: ReadingPoint | null,
  from: Date,
  multiplier = 1,
): PeriodConsumption {
  if (!initial || !final) return { initial, final, consumption: null, status: 'sem_leituras' };
  if (final.value < initial.value) return { initial, final, consumption: null, status: 'virada' };
  const consumption = Math.round((final.value - initial.value) * multiplier * 1000) / 1000;
  return { initial, final, consumption, status: initial.time > from ? 'parcial' : 'ok' };
}

export interface ConsumptionLine {
  tipo: string;
  unidade_medida: string;
  consumo: number | null;
  medidor_geral: boolean;
}

export interface ConsumptionTotal {
  tipo: string;
  unidade: string;
  total: number;
}

/**
 * Soma o consumo por tipo e unidade de medida, separando os medidores gerais: a água que passa
 * pelo geral já é a mesma das unidades, então somar os dois contaria o consumo em dobro.
 */
export function consumptionTotals(rows: ConsumptionLine[]): { totals: ConsumptionTotal[]; mainTotals: ConsumptionTotal[] } {
  const sum = (list: ConsumptionLine[]) => {
    const groups = new Map<string, ConsumptionTotal>();
    for (const r of list) {
      const key = `${r.tipo}|${r.unidade_medida}`;
      const g = groups.get(key) ?? { tipo: r.tipo, unidade: r.unidade_medida, total: 0 };
      g.total += r.consumo ?? 0;
      groups.set(key, g);
    }
    return [...groups.values()].map((g) => ({ ...g, total: Math.round(g.total * 1000) / 1000 }));
  };
  return { totals: sum(rows.filter((r) => !r.medidor_geral)), mainTotals: sum(rows.filter((r) => r.medidor_geral)) };
}

/** Participação de cada valor no total (em %), com 1 casa. */
export function shares(values: (number | null)[]): (number | null)[] {
  const total = values.reduce<number>((s, v) => s + (v ?? 0), 0);
  return values.map((v) => (v === null || total <= 0 ? null : Math.round((v / total) * 1000) / 10));
}

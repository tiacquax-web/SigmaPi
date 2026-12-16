/** Cálculos puros das análises (sem banco), para poder testar isoladamente. */

export function round(n: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function sum(values: (number | null | undefined)[]): number {
  return values.reduce<number>((s, v) => s + (v ?? 0), 0);
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Variação percentual de `current` sobre `previous` (null quando não há base). */
export function pctChange(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous <= 0) return null;
  return round(((current - previous) / previous) * 100, 1);
}

/** Média móvel simples; os primeiros pontos usam a janela disponível. Valores nulos ficam de fora. */
export function movingAverage(values: (number | null)[], window = 7): (number | null)[] {
  return values.map((_, i) => {
    const slice = values.slice(Math.max(0, i - window + 1), i + 1).filter((v): v is number => v !== null);
    return slice.length ? round(slice.reduce((a, b) => a + b, 0) / slice.length) : null;
  });
}

/** Data local (AAAA-MM-DD) de um instante no fuso. */
export function dayKey(t: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
}

/** Dias locais (AAAA-MM-DD) de `from` até `to` (inclusive o dia de `to`, se `to` não for meia-noite). */
export function daysBetween(from: Date, to: Date, tz: string): string[] {
  const out: string[] = [];
  const last = dayKey(new Date(to.getTime() - 1), tz);
  // Passo de 12 h garante passar por todos os dias mesmo com horário de verão.
  for (let t = from.getTime(); ; t += 12 * 3600_000) {
    const k = dayKey(new Date(t), tz);
    if (out[out.length - 1] !== k) out.push(k);
    if (k >= last) break;
  }
  return out;
}

/**
 * Previsão do ciclo atual: o que já foi consumido + média diária recente × dias que faltam.
 * `elapsedDays` pode ser fracionário (o dia de hoje ainda não acabou).
 */
export function projectCycle(toDate: number, recentDailyAverage: number | null, elapsedDays: number, totalDays: number): number | null {
  if (recentDailyAverage === null) return null;
  const remaining = Math.max(0, totalDays - elapsedDays);
  return round(toDate + recentDailyAverage * remaining);
}

export type RankFlag = 'alto' | 'subiu' | 'vazamento' | 'sem_leitura';

/**
 * Sinais de cada medidor no ranking:
 * - `sem_leitura`: nenhum consumo calculado no período;
 * - `vazamento`: consumo em toda hora de madrugada acima do limite;
 * - `alto`: pelo menos o dobro da mediana dos medidores comparáveis;
 * - `subiu`: mais de `riseLimit`% acima do período anterior.
 */
export function rankFlags(
  item: { total: number | null; previous: number | null; nightBase: number | null },
  ctx: { median: number | null; leakMin: number; riseLimit?: number },
): RankFlag[] {
  const flags: RankFlag[] = [];
  if (item.total === null) return ['sem_leitura'];
  if (item.nightBase !== null && item.nightBase >= ctx.leakMin) flags.push('vazamento');
  if (ctx.median !== null && ctx.median > 0 && item.total >= 2 * ctx.median) flags.push('alto');
  const change = pctChange(item.total, item.previous);
  if (change !== null && change >= (ctx.riseLimit ?? 50)) flags.push('subiu');
  return flags;
}

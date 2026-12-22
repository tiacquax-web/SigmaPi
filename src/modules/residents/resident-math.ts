import { cycleStart, localDate, zonedMidnight } from '../../common/utils/zoned.js';

/** Contas da área do morador (sem banco). */

const DAY = 86_400_000;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export interface Range {
  from: Date;
  to: Date;
}

/** Ciclo de leitura `back` ciclos atrás (0 = o atual), de meia-noite a meia-noite. */
export function cycleAt(now: Date, tz: string, billingDay: number, back = 0): Range {
  const { y, m } = localDate(cycleStart(now, tz, billingDay), tz);
  return { from: zonedMidnight(y, m - back, billingDay, tz), to: zonedMidnight(y, m - back + 1, billingDay, tz) };
}

/** Parte do período em que a pessoa morava na unidade; nulo se não morava. */
export function clip(r: Range, stay: { startsAt: Date; endsAt: Date | null }, now: Date): Range | null {
  const from = new Date(Math.max(r.from.getTime(), stay.startsAt.getTime()));
  const to = new Date(Math.min(r.to.getTime(), stay.endsAt?.getTime() ?? Infinity, now.getTime()));
  return to > from ? { from, to } : null;
}

/**
 * Conta (ou fechamento) é de quem morava na unidade no fim do ciclo. Quem saiu no meio não vê a conta
 * que fechou depois, porque ela já traz o consumo de quem entrou.
 */
export function ownsCycle(cycle: { to: Date }, stay: { startsAt: Date; endsAt: Date | null }): boolean {
  return cycle.to > stay.startsAt && (!stay.endsAt || cycle.to <= stay.endsAt);
}

/** Sem leitura há mais que isso, o medidor não está sendo lido todo dia. */
const LIVE_MS = 3 * DAY;
/** Dias de ciclo para confiar só no ritmo atual. */
const PACE_DAYS = 7;

export interface Forecast {
  volume: number;
  /** ritmo: o consumo deste ciclo; media: os ciclos anteriores. */
  basis: 'ritmo' | 'media';
}

/**
 * Consumo esperado até o fim do ciclo: o que já foi medido mais os dias que faltam. No começo do ciclo
 * mistura o ritmo atual com a média anterior, para um dia atípico não assustar.
 */
export function forecast(o: { cycle: Range; from: Date; lastReading: Date | null; consumption: number | null; dailyAverage: number | null; now: Date }): Forecast | null {
  const end = o.cycle.to.getTime();
  const live = o.lastReading !== null && o.now.getTime() - o.lastReading.getTime() <= LIVE_MS;
  if (!live || o.consumption === null) {
    if (o.dailyAverage === null) return null;
    return { volume: r3((o.dailyAverage * (end - o.from.getTime())) / DAY), basis: 'media' };
  }
  const elapsed = (o.lastReading!.getTime() - o.from.getTime()) / DAY;
  const left = Math.max(0, (end - o.lastReading!.getTime()) / DAY);
  if (elapsed <= 0 || (elapsed < 2 && o.dailyAverage === null)) return null;
  const pace = o.consumption / elapsed;
  const weight = o.dailyAverage === null ? 1 : Math.min(1, elapsed / PACE_DAYS);
  const daily = pace * weight + (o.dailyAverage ?? 0) * (1 - weight);
  return { volume: r3(o.consumption + daily * left), basis: weight >= 0.5 ? 'ritmo' : 'media' };
}

export type GoalStatus = 'ok' | 'forecast' | 'over';

/** over: já passou da meta; forecast: no ritmo atual, vai passar. */
export function goalStatus(goal: number, consumption: number | null, expected: Forecast | null): GoalStatus {
  if (consumption !== null && consumption > goal) return 'over';
  return expected && expected.volume > goal ? 'forecast' : 'ok';
}

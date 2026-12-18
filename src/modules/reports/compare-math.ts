/**
 * Comparação de consumo entre dias ou períodos (funções puras, sem banco).
 *
 * Cada período é um intervalo de datas locais (inclusivo). Dias únicos são comparados hora a hora;
 * períodos maiores, dia a dia. Os intervalos são alinhados pela posição (1ª hora, 2º dia...), então
 * "hoje x ontem" ou "este mês x mês passado" ficam lado a lado no mesmo gráfico.
 */
import { localDate, zonedMidnight } from '../../common/utils/zoned.js';

export type CompareBucket = 'hour' | 'day';

export interface PeriodSpec {
  /** Primeiro dia, YYYY-MM-DD (local). */
  from: string;
  /** Último dia, YYYY-MM-DD (local, inclusivo). */
  to: string;
}

export interface ResolvedPeriod extends PeriodSpec {
  start: Date;
  /** Meia-noite do dia seguinte ao último dia. */
  end: Date;
  days: number;
  /** Chaves dos intervalos, na ordem: YYYY-MM-DD (dia) ou YYYY-MM-DDTHH (hora). */
  slots: string[];
}

export const MAX_PERIODS = 4;
export const MAX_DAYS = 400;
/** Até quantos dias por período a comparação pode ser hora a hora. */
export const MAX_HOURLY_DAYS = 3;

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const pad = (n: number) => String(n).padStart(2, '0');
const key = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** Lê "2026-12-01..2026-12-31" ou "2026-12-17" (um dia). */
export function parsePeriod(text: string): PeriodSpec | null {
  const [a, b] = text.trim().split('..');
  const from = a?.trim();
  const to = (b ?? a)?.trim();
  if (!from || !to || !DAY_RE.test(from) || !DAY_RE.test(to)) return null;
  const valid = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  };
  if (!valid(from) || !valid(to)) return null;
  return from <= to ? { from, to } : { from: to, to: from };
}

/** Quantidade de dias (inclusivo) entre duas datas YYYY-MM-DD. */
export function daysBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000) + 1;
}

/** Hora a hora quando todos os períodos têm até 3 dias; senão dia a dia. */
export function chooseBucket(periods: PeriodSpec[], wanted?: CompareBucket): CompareBucket {
  const fitsHourly = periods.every((p) => daysBetween(p.from, p.to) <= MAX_HOURLY_DAYS);
  if (wanted === 'hour') return fitsHourly ? 'hour' : 'day';
  if (wanted === 'day') return 'day';
  return fitsHourly ? 'hour' : 'day';
}

export function resolvePeriod(p: PeriodSpec, bucket: CompareBucket, tz: string): ResolvedPeriod {
  const [fy, fm, fd] = p.from.split('-').map(Number);
  const days = daysBetween(p.from, p.to);
  const start = zonedMidnight(fy, fm, fd, tz);
  const end = zonedMidnight(fy, fm, fd + days, tz);
  const slots: string[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.UTC(fy, fm - 1, fd + i));
    const dayKey = key(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    if (bucket === 'day') slots.push(dayKey);
    else for (let h = 0; h < 24; h++) slots.push(`${dayKey}T${pad(h)}`);
  }
  return { ...p, start, end, days, slots };
}

/** Chave do intervalo (no fuso) em que cai o instante `t`. */
export function slotKey(t: Date, bucket: CompareBucket, tz: string): string {
  const { y, m, d } = localDate(t, tz);
  const dayKey = key(y, m, d);
  if (bucket === 'day') return dayKey;
  const h = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(t);
  return `${dayKey}T${pad(Number(h) % 24)}`;
}

/** Quantos intervalos do período já terminaram em `now`. */
export function completedSlots(p: ResolvedPeriod, bucket: CompareBucket, now: Date, tz: string): number {
  if (now >= p.end) return p.slots.length;
  if (now <= p.start) return 0;
  const i = p.slots.indexOf(slotKey(now, bucket, tz));
  return i < 0 ? 0 : i;
}

export const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

export function pctChange(cur: number | null, base: number | null): number | null {
  if (cur === null || base === null || base <= 0) return null;
  return Math.round(((cur - base) / base) * 1000) / 10;
}

/** Soma ignorando vazios; null quando não há nenhum valor. */
export function sumOrNull(values: (number | null | undefined)[]): number | null {
  let s = 0;
  let any = false;
  for (const v of values) {
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    s += v;
    any = true;
  }
  return any ? s : null;
}

export interface ItemSlots {
  id: string;
  /** Um vetor por período, alinhado com `slots` do período. */
  values: (number | null)[][];
}

export interface PeriodSummary {
  from: string;
  to: string;
  start: Date;
  end: Date;
  days: number;
  complete: boolean;
  slots: { key: string; value: number | null }[];
  total: number | null;
  /** Total até o mesmo ponto do 1º período quando ele ainda não terminou (ex.: hoje até agora). */
  sameTime: number | null;
  dailyAverage: number | null;
  peak: { key: string; value: number } | null;
  itemsWithData: number;
  /** Variação do 1º período sobre este (null no próprio 1º). */
  variationPercent: number | null;
}

export interface ItemSummary {
  id: string;
  totals: (number | null)[];
  sameTime: (number | null)[];
  /** 1º período sobre o 2º (até o mesmo ponto quando o 1º não terminou). */
  variationPercent: number | null;
}

/**
 * Soma os itens em cada período e calcula totais, médias, pico e variação.
 * Quando o 1º período ainda está em andamento, a variação usa só os intervalos que ele já fechou
 * (comparar "hoje até 14h" com o dia inteiro de ontem enganaria o cliente).
 */
export function compareSummary(periods: ResolvedPeriod[], items: ItemSlots[], bucket: CompareBucket, now: Date, tz: string) {
  const firstDone = periods.length ? completedSlots(periods[0], bucket, now, tz) : 0;
  const firstComplete = periods.length ? now >= periods[0].end : true;
  const cut = firstComplete ? Infinity : firstDone;

  const itemSummaries: ItemSummary[] = items.map((it) => {
    const totals = periods.map((_, i) => {
      const t = sumOrNull(it.values[i] ?? []);
      return t === null ? null : round(t);
    });
    const sameTime = periods.map((_, i) => {
      const t = sumOrNull((it.values[i] ?? []).slice(0, cut === Infinity ? undefined : cut));
      return t === null ? null : round(t);
    });
    const ref = firstComplete ? totals : sameTime;
    return { id: it.id, totals, sameTime, variationPercent: periods.length > 1 ? pctChange(ref[0], ref[1]) : null };
  });

  const summaries: PeriodSummary[] = periods.map((p, i) => {
    const slots = p.slots.map((k, j) => {
      const v = sumOrNull(items.map((it) => it.values[i]?.[j] ?? null));
      return { key: k, value: v === null ? null : round(v) };
    });
    const total = sumOrNull(slots.map((s) => s.value));
    const sameTime = firstComplete ? total : sumOrNull(slots.slice(0, cut).map((s) => s.value));
    const complete = now >= p.end;
    const elapsedDays = complete ? p.days : Math.max((now.getTime() - p.start.getTime()) / 86_400_000, 1 / 24);
    let peak: { key: string; value: number } | null = null;
    for (const s of slots) if (s.value !== null && (!peak || s.value > peak.value)) peak = { key: s.key, value: s.value };
    return {
      from: p.from,
      to: p.to,
      start: p.start,
      end: p.end,
      days: p.days,
      complete,
      slots,
      total: total === null ? null : round(total),
      sameTime: sameTime === null ? null : round(sameTime),
      dailyAverage: total === null ? null : round(total / elapsedDays),
      peak,
      itemsWithData: items.filter((it) => (it.values[i] ?? []).some((v) => v !== null)).length,
      variationPercent: null,
    };
  });
  const ref = summaries[0];
  for (let i = 1; i < summaries.length; i++) {
    summaries[i].variationPercent = firstComplete ? pctChange(ref.total, summaries[i].total) : pctChange(ref.sameTime, summaries[i].sameTime);
  }
  return { periods: summaries, items: itemSummaries, firstComplete, completedSlots: firstDone };
}

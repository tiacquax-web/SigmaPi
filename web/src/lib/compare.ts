/** Atalhos e rótulos da comparação de consumo (dias e períodos). Datas sempre no horário local. */
import { inputDate } from './format';

export type CompareMode = 'days' | 'periods';

export type DayPreset = 'today-yesterday' | 'today-lastweek' | 'yesterday-before' | 'custom';
export type PeriodPresetKey = 'week' | 'month' | '30d' | 'year' | 'custom';

export interface RangeSpec {
  from: string;
  to: string;
}

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const day = (d: Date) => inputDate(d);

export const DAY_PRESETS: { value: DayPreset; label: string }[] = [
  { value: 'today-yesterday', label: 'Hoje x ontem' },
  { value: 'today-lastweek', label: 'Hoje x mesmo dia da semana passada' },
  { value: 'yesterday-before', label: 'Ontem x anteontem' },
  { value: 'custom', label: 'Escolher dias' },
];

export const PERIOD_PRESETS: { value: PeriodPresetKey; label: string }[] = [
  { value: 'week', label: 'Últimos 7 dias x 7 anteriores' },
  { value: 'month', label: 'Este mês x mês passado' },
  { value: '30d', label: 'Últimos 30 dias x 30 anteriores' },
  { value: 'year', label: 'Este mês x mesmo mês do ano passado' },
  { value: 'custom', label: 'Escolher períodos' },
];

/** Dias do atalho (o primeiro é o principal). */
export function dayPreset(p: Exclude<DayPreset, 'custom'>, now = new Date()): string[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (p === 'today-yesterday') return [day(today), day(addDays(today, -1))];
  if (p === 'today-lastweek') return [day(today), day(addDays(today, -7))];
  return [day(addDays(today, -1)), day(addDays(today, -2))];
}

/** Períodos do atalho (o primeiro é o principal). Mês em andamento vai até hoje. */
export function periodPreset(p: Exclude<PeriodPresetKey, 'custom'>, now = new Date()): RangeSpec[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (p === 'week' || p === '30d') {
    const n = p === 'week' ? 7 : 30;
    return [
      { from: day(addDays(today, -(n - 1))), to: day(today) },
      { from: day(addDays(today, -(2 * n - 1))), to: day(addDays(today, -n)) },
    ];
  }
  const first = new Date(today.getFullYear(), today.getMonth(), 1);
  if (p === 'month') {
    const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    return [
      { from: day(first), to: day(today) },
      { from: day(prev), to: day(addDays(first, -1)) },
    ];
  }
  const ly = new Date(today.getFullYear() - 1, today.getMonth(), 1);
  const lyEnd = new Date(today.getFullYear() - 1, today.getMonth() + 1, 0);
  return [
    { from: day(first), to: day(today) },
    { from: day(ly), to: day(lyEnd) },
  ];
}

/** Texto enviado à API: "2026-12-18" ou "2026-12-01..2026-12-31". */
export const rangeParam = (r: RangeSpec) => (r.from === r.to ? r.from : `${r.from}..${r.to}`);

const WEEKDAY = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const MONTH = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function parse(d: string) {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(y, m - 1, dd);
}

/** "18/12" */
export function shortDay(d: string) {
  const [, m, dd] = d.split('-');
  return `${dd}/${m}`;
}

/** Nome amigável do período: "Hoje", "Ontem", "qua, 10/12", "dez/2026", "01/12 a 07/12". */
export function periodLabel(r: RangeSpec, now = new Date()): string {
  const today = day(now);
  const yesterday = day(addDays(now, -1));
  if (r.from === r.to) {
    if (r.from === today) return 'Hoje';
    if (r.from === yesterday) return 'Ontem';
    return `${WEEKDAY[parse(r.from).getDay()]}, ${shortDay(r.from)}`;
  }
  const a = parse(r.from);
  const b = parse(r.to);
  const monthEnd = new Date(a.getFullYear(), a.getMonth() + 1, 0);
  if (a.getDate() === 1 && a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear() && (b.getDate() === monthEnd.getDate() || r.to === today))
    return `${MONTH[a.getMonth()]}/${a.getFullYear()}${r.to === today && b.getDate() !== monthEnd.getDate() ? ' (até hoje)' : ''}`;
  const sameYear = a.getFullYear() === b.getFullYear() && a.getFullYear() === now.getFullYear();
  const fmt = (d: Date, s: string) => (sameYear ? shortDay(s) : `${shortDay(s)}/${String(d.getFullYear()).slice(2)}`);
  return `${fmt(a, r.from)} a ${fmt(b, r.to)}`;
}

/** Rótulo do eixo para a posição i: "14h" (hora a hora) ou "Dia 3" (dia a dia). */
export function slotAxisLabel(bucket: 'hour' | 'day', i: number, firstKey?: string): string {
  if (bucket === 'hour') {
    const h = firstKey ? Number(firstKey.slice(11, 13)) : 0;
    return `${String((h + i) % 24).padStart(2, '0')}h`;
  }
  return `Dia ${i + 1}`;
}

/** Rótulo da chave real de um intervalo: "qua 10/12, 14h" ou "qua 10/12". */
export function slotKeyLabel(key: string): string {
  const d = key.slice(0, 10);
  const base = `${WEEKDAY[parse(d).getDay()]} ${shortDay(d)}`;
  return key.length > 10 ? `${base}, ${key.slice(11, 13)}h` : base;
}

export function variationText(v: number | null): string {
  if (v === null) return 'sem base de comparação';
  if (v === 0) return 'igual';
  return `${v > 0 ? '+' : ''}${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
}

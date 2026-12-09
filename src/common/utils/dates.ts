import { APP_TIMEZONE } from './timezone.js';

/** Diferença (ms) entre o horário local do fuso `tz` e UTC no instante `date`. */
function tzOffsetMs(date: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Converte data/hora "de parede" num fuso para o instante UTC correspondente. */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): Date {
  const guess = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  const first = new Date(guess.getTime() - tzOffsetMs(guess, tz));
  // Segunda passada corrige horários perto de mudança de fuso.
  return new Date(guess.getTime() - tzOffsetMs(first, tz));
}

/**
 * Interpreta datas em vários formatos usados pelos provedores:
 * ISO com fuso, "2025-06-02 00:00" ou "2025-06-02T03:02:14" sem fuso (usa `tz`),
 * "02/06/2025 08:15" (dia/mês/ano), epoch em segundos/ms/µs, Date e bigint.
 */
export function parseFlexibleDate(value: unknown, tz: string = APP_TIMEZONE): Date | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'bigint') value = Number(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const abs = Math.abs(value);
    const ms = abs > 1e14 ? value / 1000 : abs > 1e11 ? value : value * 1000;
    return new Date(ms);
  }
  const s = String(value).trim();
  if (/^\d+$/.test(s)) return parseFlexibleDate(Number(s), tz);

  // Com fuso explícito (Z ou ±hh:mm): o Date resolve.
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s) && /^\d{4}-\d{2}-\d{2}/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?$/);
  if (m) return zonedToUtc(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), tz);
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) return zonedToUtc(+m[3], +m[2], +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), tz);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Utilitários de data no fuso da aplicação (sem dependências). */

function parts(t: number, tz: string) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

/** Diferença (ms) entre o horário local do fuso e UTC no instante `t`. */
export function tzOffset(t: number, tz: string): number {
  const p = parts(t, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000;
}

/** Instante UTC da meia-noite local de y-m-d no fuso. */
export function zonedMidnight(y: number, m: number, d: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d);
  const first = guess - tzOffset(guess, tz);
  return new Date(guess - tzOffset(first, tz));
}

/** Data local (ano, mês, dia) de um instante. */
export function localDate(t: Date, tz: string) {
  const p = parts(t.getTime(), tz);
  return { y: p.y, m: p.m, d: p.d };
}

/** Início do dia local de `t`, deslocado `daysAgo` dias. */
export function startOfLocalDay(t: Date, tz: string, daysAgo = 0): Date {
  const { y, m, d } = localDate(t, tz);
  return zonedMidnight(y, m, d - daysAgo, tz);
}

/** Início do ciclo de leitura atual: último dia `billingDay` (00:00 local) até `t`. */
export function cycleStart(t: Date, tz: string, billingDay = 1): Date {
  const { y, m, d } = localDate(t, tz);
  return d >= billingDay ? zonedMidnight(y, m, billingDay, tz) : zonedMidnight(y, m - 1, billingDay, tz);
}

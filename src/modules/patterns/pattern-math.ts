/**
 * Padrão de consumo por dispositivo (cálculo puro, sem banco).
 *
 * Cada medidor (e cada caixa d'água, pela saída de água estimada pelo nível) aprende o próprio
 * comportamento: quanto costuma consumir em cada hora do dia, separado em dias úteis e fim de semana,
 * quanto costuma ter consumido até cada hora, o consumo do dia, o piso da madrugada e, nas caixas,
 * o nível habitual de cada hora. Os alertas comparam o agora com esse padrão.
 *
 * Mínimo para desenhar o padrão: MIN_DAYS dias válidos (dia com pelo menos MIN_HOURS_PER_DAY horas
 * medidas). Adaptação: os dias recentes pesam mais (meia-vida HALF_LIFE_DAYS) e, se o consumo do dia
 * muda de patamar de forma consistente (mudança de morador, reforma, piscina nova), o padrão
 * recomeça a partir da mudança e precisa de MIN_DAYS_AFTER_CHANGE dias para voltar a alertar.
 */

export const PATTERN_DEFAULTS = {
  /** Janela de histórico considerada. */
  windowDays: 56,
  /** Peso de um dia cai pela metade a cada N dias (dias recentes pesam mais). */
  halfLifeDays: 14,
  /** Dias válidos necessários para o primeiro padrão. */
  minDays: 14,
  /** Horas medidas para um dia contar como válido. */
  minHoursPerDay: 20,
  /** Dias de um tipo (útil/fim de semana) para ter padrão próprio; abaixo disso usa todos os dias. */
  minDaysPerType: 4,
  /** Dias recentes usados para detectar mudança de patamar. */
  changeWindow: 7,
  /** Quantos desses dias precisam estar fora do padrão, no mesmo sentido. */
  changeMinDays: 5,
  /** Dias após a mudança para o padrão novo valer. */
  minDaysAfterChange: 7,
};

export type PatternOptions = typeof PATTERN_DEFAULTS & { tz: string; now: Date };

export type DayType = 'weekday' | 'weekend';

export interface Stats {
  n: number;
  q10: number;
  q25: number;
  median: number;
  q75: number;
  q90: number;
}

export interface SlotStats extends Stats {
  /** Parte das horas (0–1) em que houve consumo. */
  activeShare: number;
}

export interface HourValue {
  /** Início da hora (instante UTC). */
  t: Date;
  value: number;
}

export type PatternStatus = 'learning' | 'adapting' | 'ready';

export interface DevicePatternProfile {
  version: 1;
  status: PatternStatus;
  /** Dias válidos usados no padrão. */
  validDays: number;
  /** Dias necessários (MIN_DAYS, ou MIN_DAYS_AFTER_CHANGE depois de uma mudança). */
  requiredDays: number;
  firstDay: string | null;
  lastDay: string | null;
  /** Data (local, aaaa-mm-dd) em que o padrão recomeçou por mudança de patamar. */
  adaptedSince: string | null;
  /** Sentido da última mudança detectada. */
  change: 'up' | 'down' | null;
  /** Escala mínima de variação (evita alertas por diferenças irrisórias). */
  scale: number;
  hourly: Record<DayType, SlotStats[]>;
  /** Consumo acumulado do dia até o fim de cada hora. */
  cumulative: Record<DayType, Stats[]>;
  daily: Record<DayType, Stats>;
  /** Menor consumo por hora entre 01h e 05h de cada noite. */
  night: Stats | null;
  /** Caixas d'água: nível (%) habitual de cada hora. */
  level?: Stats[] | null;
}

// ---------- estatística ----------

/** Quantil ponderado (interpolado). */
export function weightedQuantile(values: number[], weights: number[], q: number): number {
  if (!values.length) return 0;
  const idx = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return values[idx[Math.floor((idx.length - 1) * q)]];
  // posição de cada ponto no meio do seu peso
  let acc = 0;
  const pos: number[] = [];
  for (const i of idx) {
    pos.push((acc + weights[i] / 2) / total);
    acc += weights[i];
  }
  if (q <= pos[0]) return values[idx[0]];
  for (let k = 1; k < idx.length; k++) {
    if (q <= pos[k]) {
      const f = (q - pos[k - 1]) / (pos[k] - pos[k - 1] || 1);
      return values[idx[k - 1]] + f * (values[idx[k]] - values[idx[k - 1]]);
    }
  }
  return values[idx[idx.length - 1]];
}

export function stats(values: number[], weights?: number[]): Stats {
  const w = weights ?? values.map(() => 1);
  const q = (p: number) => round(weightedQuantile(values, w, p));
  return { n: values.length, q10: q(0.1), q25: q(0.25), median: q(0.5), q75: q(0.75), q90: q(0.9) };
}

// ---------- calendário local ----------

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function localParts(t: Date, tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', hourCycle: 'h23', weekday: 'short' });
    fmtCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(t).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, weekday: p.weekday as string };
}

export function dayTypeOf(weekday: string): DayType {
  return weekday === 'Sat' || weekday === 'Sun' ? 'weekend' : 'weekday';
}

/** Dia local, hora local e tipo do dia de um instante. */
export function localSlot(t: Date, tz: string) {
  const p = localParts(t, tz);
  return { day: p.day, hour: p.hour, type: dayTypeOf(p.weekday) };
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

// ---------- aprendizado ----------

interface Day {
  day: string;
  type: DayType;
  hours: (number | null)[];
  total: number;
  measured: number;
}

function groupDays(series: HourValue[], tz: string): Day[] {
  const byDay = new Map<string, Day>();
  for (const s of series) {
    const { day, hour, type } = localSlot(s.t, tz);
    let d = byDay.get(day);
    if (!d) {
      d = { day, type, hours: Array(24).fill(null), total: 0, measured: 0 };
      byDay.set(day, d);
    }
    if (d.hours[hour] === null) d.measured++;
    d.hours[hour] = (d.hours[hour] ?? 0) + s.value;
  }
  for (const d of byDay.values()) d.total = d.hours.reduce<number>((a, b) => a + (b ?? 0), 0);
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/**
 * Aprende o padrão de consumo de um dispositivo a partir do consumo por hora.
 * `series` deve conter só horas medidas de ponta a ponta (sem buracos somados).
 * `minScale`: menor variação que importa, na unidade do dispositivo (ex.: 0,005 m³ = 5 L).
 */
export function learnPattern(
  series: HourValue[],
  opts: Partial<PatternOptions> & { tz: string; now: Date },
  previous?: Pick<DevicePatternProfile, 'adaptedSince' | 'change'> | null,
  minScale = 0,
  levels?: HourValue[],
): DevicePatternProfile {
  const o = { ...PATTERN_DEFAULTS, ...opts };
  const today = localSlot(o.now, o.tz).day;
  let days = groupDays(series, o.tz).filter((d) => d.day < today && daysBetween(d.day, today) <= o.windowDays && d.measured >= o.minHoursPerDay);
  let adaptedSince = previous?.adaptedSince ?? null;
  let change = previous?.change ?? null;
  if (adaptedSince) days = days.filter((d) => d.day >= adaptedSince!);

  // Mudança de patamar: os últimos dias fora do padrão dos dias anteriores, sempre no mesmo sentido.
  const recent = days.slice(-o.changeWindow);
  const older = days.slice(0, -o.changeWindow);
  if (recent.length === o.changeWindow && older.length >= o.minDaysAfterChange) {
    const base = (type: DayType) => {
      const own = older.filter((d) => d.type === type);
      const pool = own.length >= o.minDaysPerType ? own : older;
      return stats(pool.map((d) => d.total));
    };
    const ref = { weekday: base('weekday'), weekend: base('weekend') };
    const dir = recent.map((d) => {
      const s = ref[d.type];
      const margin = Math.max(s.q75 - s.q25, s.median * 0.25, minScale * 24);
      if (d.total > s.q90 + margin) return 1;
      if (d.total < s.q10 - margin) return -1;
      return 0;
    });
    const ups = dir.filter((x) => x === 1).length;
    const downs = dir.filter((x) => x === -1).length;
    if (ups >= o.changeMinDays || downs >= o.changeMinDays) {
      const sign = ups >= o.changeMinDays ? 1 : -1;
      const first = dir.findIndex((x) => x === sign);
      adaptedSince = recent[first].day;
      change = sign === 1 ? 'up' : 'down';
      days = days.filter((d) => d.day >= adaptedSince!);
    }
  }

  const requiredDays = adaptedSince ? o.minDaysAfterChange : o.minDays;
  const weightOf = (d: Day) => Math.pow(0.5, daysBetween(d.day, today) / o.halfLifeDays);

  const forType = (type: DayType) => {
    const own = days.filter((d) => d.type === type);
    return own.length >= o.minDaysPerType ? own : days;
  };

  const hourly = {} as Record<DayType, SlotStats[]>;
  const cumulative = {} as Record<DayType, Stats[]>;
  const daily = {} as Record<DayType, Stats>;
  for (const type of ['weekday', 'weekend'] as DayType[]) {
    const pool = forType(type);
    hourly[type] = Array.from({ length: 24 }, (_, h) => {
      const vals: number[] = [];
      const ws: number[] = [];
      for (const d of pool) {
        if (d.hours[h] === null) continue;
        vals.push(d.hours[h]!);
        ws.push(weightOf(d));
      }
      const s = stats(vals, ws);
      return { ...s, activeShare: vals.length ? round(vals.filter((v) => v > minScale / 10).length / vals.length, 2) : 0 };
    });
    cumulative[type] = Array.from({ length: 24 }, (_, h) => {
      const vals: number[] = [];
      const ws: number[] = [];
      for (const d of pool) {
        // só dias com todas as horas até h medidas
        let acc = 0;
        let ok = true;
        for (let k = 0; k <= h; k++) {
          if (d.hours[k] === null) {
            ok = false;
            break;
          }
          acc += d.hours[k]!;
        }
        if (!ok) continue;
        vals.push(acc);
        ws.push(weightOf(d));
      }
      return stats(vals, ws);
    });
    daily[type] = stats(
      pool.map((d) => d.total),
      pool.map(weightOf),
    );
  }

  const nights = days
    .map((d) => {
      const h = d.hours.slice(1, 5);
      return h.every((v) => v !== null) ? { v: Math.min(...(h as number[])), w: weightOf(d) } : null;
    })
    .filter((x): x is { v: number; w: number } => !!x);

  const typicalHour = Math.max(daily.weekday.median, daily.weekend.median) / 24;
  const scale = round(Math.max(minScale, typicalHour * 0.25));

  let level: Stats[] | null = null;
  if (levels?.length) {
    const cut = adaptedSince;
    const byHour: { v: number[]; w: number[] }[] = Array.from({ length: 24 }, () => ({ v: [], w: [] }));
    for (const l of levels) {
      const { day, hour } = localSlot(l.t, o.tz);
      if (day >= today || daysBetween(day, today) > o.windowDays || (cut && day < cut)) continue;
      byHour[hour].v.push(l.value);
      byHour[hour].w.push(Math.pow(0.5, daysBetween(day, today) / o.halfLifeDays));
    }
    level = byHour.map((b) => stats(b.v, b.w));
  }

  const status: PatternStatus = days.length >= requiredDays ? 'ready' : adaptedSince ? 'adapting' : 'learning';
  return {
    version: 1,
    status,
    validDays: days.length,
    requiredDays,
    firstDay: days[0]?.day ?? null,
    lastDay: days[days.length - 1]?.day ?? null,
    adaptedSince,
    change,
    scale,
    hourly,
    cumulative,
    daily,
    night: nights.length ? stats(nights.map((x) => x.v), nights.map((x) => x.w)) : null,
    level,
  };
}

// ---------- avaliação ----------

export type PatternCheck = 'hour_high' | 'day_high' | 'day_low' | 'night' | 'idle' | 'level_low';

export interface PatternReason {
  check: PatternCheck;
  /** Quantas "faixas normais" acima (ou abaixo) do habitual. Dispara quando >= limite da regra. */
  score: number;
  value: number;
  expected: number;
  /** Até onde ainda é normal. */
  limit: number;
  hour?: number;
  hours?: number;
}

export interface PatternEvaluation {
  score: number;
  reasons: PatternReason[];
  evaluatedAt: string;
}

/**
 * Compara as horas recentes com o padrão. `recent` = consumo por hora das últimas ~30 horas
 * (só horas completas). `threshold` = sensibilidade da regra (1,5 alta; 2 normal; 3 baixa):
 * usada aqui só para escolher o "limite" mostrado na mensagem.
 */
export function evaluatePattern(
  p: DevicePatternProfile,
  recent: HourValue[],
  now: Date,
  tz: string,
  threshold = 2,
  levelNow?: { t: Date; value: number } | null,
): PatternEvaluation {
  const reasons: PatternReason[] = [];
  const out = (): PatternEvaluation => ({
    score: reasons.length ? round(Math.max(...reasons.map((r) => r.score)), 2) : 0,
    reasons: reasons.sort((a, b) => b.score - a.score),
    evaluatedAt: now.toISOString(),
  });
  if (p.status !== 'ready') return out();

  const cur = localSlot(now, tz);
  const byKey = new Map<string, { hour: number; type: DayType; value: number; t: Date }>();
  for (const r of recent) {
    const s = localSlot(r.t, tz);
    byKey.set(`${s.day}:${s.hour}`, { hour: s.hour, type: s.type, value: r.value, t: r.t });
  }
  const sorted = [...byKey.values()].sort((a, b) => a.t.getTime() - b.t.getTime());
  const spread = (s: Stats) => Math.max(s.q75 - s.q25, p.scale);

  // 1) Hora mais recente (completa) acima do habitual para aquela hora.
  const last = sorted[sorted.length - 1];
  if (last && now.getTime() - last.t.getTime() <= 2 * 3600 * 1000) {
    const s = p.hourly[last.type][last.hour];
    if (s.n >= 3 && last.value > s.q75) {
      const score = (last.value - s.q75) / spread(s);
      if (score > 0 && last.value - s.median >= p.scale) {
        reasons.push({ check: 'hour_high', score: round(score, 2), value: round(last.value), expected: s.median, limit: round(s.q75 + threshold * spread(s)), hour: last.hour });
      }
    }
  }

  // 2) Acumulado de hoje x acumulado habitual até a mesma hora.
  const todayHours = sorted.filter((x) => localSlot(x.t, tz).day === cur.day);
  const lastHour = todayHours.length ? todayHours[todayHours.length - 1].hour : -1;
  const complete = todayHours.length === lastHour + 1;
  if (complete && lastHour >= 5) {
    const acc = todayHours.reduce((a, b) => a + b.value, 0);
    const s = p.cumulative[cur.type][lastHour];
    const sp = Math.max(s.q75 - s.q25, p.scale * 2);
    if (s.n >= 3 && acc > s.q75) {
      const score = (acc - s.q75) / sp;
      if (acc - s.median >= p.scale * 2) reasons.push({ check: 'day_high', score: round(score, 2), value: round(acc), expected: s.median, limit: round(s.q75 + threshold * sp), hour: lastHour });
    }
    // 3) Muito abaixo do habitual (medidor travado, unidade vazia), só com o dia avançado.
    if (s.n >= 3 && lastHour >= 11 && s.q25 >= p.scale * 4 && acc < s.q25) {
      const score = (s.q25 - acc) / sp;
      reasons.push({ check: 'day_low', score: round(score, 2), value: round(acc), expected: s.median, limit: round(Math.max(0, s.q25 - threshold * sp)), hour: lastHour });
    }
  }

  // 4) Madrugada de hoje (01h–05h) acima do piso habitual: vazamento ou uso fora do comum.
  if (p.night && p.night.n >= 3 && cur.hour >= 5) {
    const night = [1, 2, 3, 4].map((h) => todayHours.find((x) => x.hour === h)?.value);
    if (night.every((v) => v !== undefined)) {
      const min = Math.min(...(night as number[]));
      const sp = spread(p.night);
      if (min > p.night.q75 && min - p.night.median >= p.scale / 2) {
        reasons.push({ check: 'night', score: round((min - p.night.q75) / sp, 2), value: round(min), expected: p.night.median, limit: round(p.night.q75 + threshold * sp) });
      }
    }
  }

  // 5) Sem consumo há horas em que quase sempre há consumo.
  let idle = 0;
  let expectedIdle = 0;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const x = sorted[i];
    if (x.value > p.scale / 10) break;
    idle++;
    if (p.hourly[x.type][x.hour].activeShare >= 0.9) expectedIdle++;
  }
  if (expectedIdle >= 3) reasons.push({ check: 'idle', score: round(expectedIdle / 2, 2), value: 0, expected: 0, limit: 0, hours: idle });

  // 6) Caixa d'água: nível abaixo do habitual para esta hora.
  if (levelNow && p.level && now.getTime() - levelNow.t.getTime() <= 2 * 3600 * 1000) {
    const s = p.level[localSlot(levelNow.t, tz).hour];
    if (s.n >= 5 && levelNow.value < s.q25) {
      const sp = Math.max(s.q75 - s.q25, 5);
      reasons.push({ check: 'level_low', score: round((s.q25 - levelNow.value) / sp, 2), value: round(levelNow.value, 1), expected: s.median, limit: round(Math.max(0, s.q25 - threshold * sp), 1), hour: localSlot(levelNow.t, tz).hour });
    }
  }

  return out();
}

export function round(n: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

const fmt = (v: number, unit: string) => {
  if (unit === 'm3') return v < 1 ? `${Math.round(v * 1000).toLocaleString('pt-BR')} L` : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m³`;
  if (unit === 'L') return `${Math.round(v).toLocaleString('pt-BR')} L`;
  return `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${unit}`;
};
const hh = (h: number) => `${String(h).padStart(2, '0')}h`;

/** Frase em português para cada motivo (unidade do dispositivo: m3, kWh, L...). */
export function describeReason(r: PatternReason, unit: string): string {
  switch (r.check) {
    case 'hour_high':
      return `consumiu ${fmt(r.value, unit)} entre ${hh(r.hour!)} e ${hh((r.hour! + 1) % 24)}; o normal nesse horário é ${fmt(r.expected, unit)}`;
    case 'day_high':
      return `consumiu ${fmt(r.value, unit)} hoje até ${hh((r.hour! + 1) % 24)}; o normal até essa hora é ${fmt(r.expected, unit)}`;
    case 'day_low':
      return `consumiu só ${fmt(r.value, unit)} hoje até ${hh((r.hour! + 1) % 24)}; o normal até essa hora é ${fmt(r.expected, unit)}`;
    case 'night':
      return `consumo contínuo de madrugada de pelo menos ${fmt(r.value, unit)} por hora (o normal é ${fmt(r.expected, unit)}); possível vazamento`;
    case 'idle':
      return `sem consumo há ${r.hours} horas, em horários em que quase sempre há consumo (medidor parado ou imóvel vazio?)`;
    case 'level_low':
      return `nível em ${r.value.toLocaleString('pt-BR')}% às ${hh(r.hour!)}; nesse horário costuma estar em ${r.expected.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%`;
  }
}

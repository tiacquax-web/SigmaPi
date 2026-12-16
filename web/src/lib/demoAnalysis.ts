/**
 * Análises simuladas para o modo demonstração: unidades sintéticas com rotina realista
 * (picos de manhã e à noite, fim de semana diferente), uma com vazamento, uma muito acima
 * da média, uma sem leitura e o medidor geral registrando um pouco mais que as unidades.
 */
import type { Analysis, AnalysisRankRow, AnalysisReservoir, Condominium, RankFlag } from './types';

const H = 3_600_000;
const DAY = 24 * H;
const r3 = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
function noise(a: number, b: number) {
  const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return x - Math.floor(x);
}
/** Curva do dia (média 1): pico 7–9h e 19–21h, vale de madrugada. */
function shape(hour: number, weekend: boolean) {
  const morning = Math.exp(-((hour - (weekend ? 10 : 7.5)) ** 2) / 3);
  const evening = Math.exp(-((hour - 20) ** 2) / 4);
  const day = hour >= 9 && hour <= 18 ? 0.45 : 0;
  return 0.06 + (weekend ? 1.6 : 2.1) * morning + 1.7 * evening + day;
}
const SHAPE_SUM = (we: boolean) => Array.from({ length: 24 }, (_, h) => shape(h, we)).reduce((a, b) => a + b, 0);

interface SynthUnit {
  condo: number;
  label: string;
  litersDay: number;
  leakLh: number;
  silent?: boolean;
  rise?: boolean;
}

function unitsFor(condoIdx: number, n: number): SynthUnit[] {
  const out: SynthUnit[] = [];
  for (let i = 0; i < n; i++) {
    const tower = condoIdx === 0 ? (i < n / 2 ? 'Torre A' : 'Torre B') : `Bloco ${1 + (i % 3)}`;
    const floor = 1 + Math.floor((i % (n / 2)) / 2);
    const label = `${tower} · ${floor}0${1 + (i % 2)}`;
    out.push({ condo: condoIdx, label, litersDay: 260 + 520 * noise(condoIdx + 1, i), leakLh: 0 });
  }
  return out;
}

export function demoAnalysis(q: URLSearchParams, condos: Condominium[], reservoirNames: { id: string; name: string; capacityLiters: number; groupName: string | null }[]): Analysis {
  const now = Date.now();
  const to = Math.min(q.get('to') ? Date.parse(q.get('to')!) : now, now);
  const from = q.get('from') ? Date.parse(q.get('from')!) : to - 30 * DAY;
  const condoId = q.get('condominiumId');
  const utility = (q.get('utility') ?? 'water') as Analysis['scope']['utility'];
  const condoList = condos.filter((c) => !condoId || c.id === condoId);
  const len = to - from;
  const prevFrom = from - len;

  const units: (SynthUnit & { condoId: string; condoName: string })[] = [];
  condoList.forEach((c) => {
    const idx = condos.indexOf(c);
    const list = unitsFor(idx, idx === 0 ? 24 : 12);
    if (idx === 0) {
      list[3].leakLh = 9;
      list[7].litersDay = 1500;
      list[15].silent = true;
      list[11].rise = true;
    } else {
      list[5].leakLh = 4;
    }
    for (const u of list) units.push({ ...u, condoId: c.id, condoName: c.name });
  });
  const factor = utility === 'water' ? 0.001 : utility === 'energy' ? 0.012 : 0.0004;

  /** Consumo (na unidade de exibição) de uma unidade num dia local. */
  const dayValue = (u: (typeof units)[number], i: number, dayStart: number) => {
    const d = new Date(dayStart);
    const we = d.getDay() === 0 || d.getDay() === 6;
    const season = 1 + 0.08 * Math.sin(dayStart / (DAY * 9));
    const riseK = u.rise && dayStart > now - 30 * DAY ? 1.8 : 1;
    return (u.litersDay * (we ? 1.18 : 1) * season * riseK * (0.82 + 0.36 * noise(i, Math.floor(dayStart / DAY))) + u.leakLh * 24) * factor;
  };

  const startDay = (ms: number) => {
    const d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  const keyOf = (ms: number) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const daysIn = (a: number, b: number) => {
    const out: number[] = [];
    for (let t = startDay(a); t < b; t += DAY) out.push(t);
    return out;
  };
  const frac = (dayStart: number, a: number, b: number) => Math.max(0, Math.min(dayStart + DAY, b) - Math.max(dayStart, a)) / DAY;
  const days = daysIn(from, to);
  const prevDays = daysIn(prevFrom, from);

  const totalOf = (u: (typeof units)[number], i: number, ds: number[], a: number, b: number) => (u.silent ? null : ds.reduce((s, d) => s + dayValue(u, i, d) * frac(d, a, b), 0));
  const cur = units.map((u, i) => totalOf(u, i, days, from, to));
  const prev = units.map((u, i) => totalOf(u, i, prevDays, prevFrom, from));
  const total = cur.reduce<number>((s, v) => s + (v ?? 0), 0);
  const previousTotal = prev.reduce<number>((s, v) => s + (v ?? 0), 0);
  const pctCh = (a: number | null, b: number | null) => (a === null || b === null || b <= 0 ? null : r3(((a - b) / b) * 100, 1));
  const periodDays = len / DAY;

  const dailyVals = days.map((d) => r3(units.reduce((s, u, i) => s + (u.silent ? 0 : dayValue(u, i, d) * frac(d, from, to)), 0)));
  const prevVals = prevDays.map((d) => r3(units.reduce((s, u, i) => s + (u.silent ? 0 : dayValue(u, i, d) * frac(d, prevFrom, from)), 0)));
  const daily = days.map((d, i) => {
    const win = dailyVals.slice(Math.max(0, i - 6), i + 1);
    return { date: keyOf(d), value: dailyVals[i], previous: prevVals[i] ?? null, avg7: r3(win.reduce((a, b) => a + b, 0) / win.length) };
  });

  const sorted = cur.filter((v): v is number => v !== null).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const ranking: AnalysisRankRow[] = units
    .map((u, i) => {
      const t = cur[i] === null ? null : r3(cur[i]!);
      const p = prev[i] === null ? null : r3(prev[i]!);
      const nightBase = u.silent ? null : r3((u.litersDay * shape(3, false) / SHAPE_SUM(false) * 0.2 + u.leakLh) * factor, 4);
      const flags: RankFlag[] = [];
      if (t === null) flags.push('sem_leitura');
      else {
        if (u.leakLh) flags.push('vazamento');
        if (median > 0 && t >= 2 * median) flags.push('alto');
        const ch = pctCh(t, p);
        if (ch !== null && ch >= 50) flags.push('subiu');
      }
      return {
        meterId: `demo-m-${i}`,
        deviceId: `demo-d-${i}`,
        code: `HD-${20410 + i * 7}`,
        name: `Hidrômetro ${u.label}`,
        unitId: null,
        unitLabel: u.label,
        condominiumId: u.condoId,
        condominium: u.condoName,
        total: t,
        previous: p,
        variationPercent: pctCh(t, p),
        share: t !== null && total > 0 ? r3((t / total) * 100, 1) : null,
        dailyAverage: t !== null ? r3(t / periodDays) : null,
        nightBase,
        flags,
      };
    })
    .sort((a, b) => (b.total ?? -1) - (a.total ?? -1));

  // Perfil por hora e mapa de calor: média diária das unidades distribuída pela curva.
  const perDay = total / Math.max(periodDays, 1 / 24);
  const leakH = units.reduce((s, u) => s + u.leakLh * factor, 0);
  const hourVal = (h: number, we: boolean, dow: number) => ((perDay - leakH * 24) * shape(h, we)) / SHAPE_SUM(we) * (1 + 0.06 * Math.sin(dow + h)) + leakH;
  const hourlyProfile = Array.from({ length: 24 }, (_, h) => ({ hour: h, weekday: r3(hourVal(h, false, 2), 4), weekend: r3(hourVal(h, true, 6), 4) }));
  const heatmap = [0, 1, 2, 3, 4, 5, 6].flatMap((dow) => Array.from({ length: 24 }, (_, h) => ({ dow, hour: h, value: r3(hourVal(h, dow === 0 || dow === 6, dow), 4) })));
  const nightDays = days.slice(-35);
  const nightFlow = nightDays.map((d, i) => ({ date: keyOf(d), value: r3((leakH * (i > nightDays.length * 0.6 ? 1.5 : 1) + hourVal(3, false, 1) * 0.25 - leakH * 0.25) * (0.9 + 0.2 * noise(9, i)), 4) }));

  const condoRows = condoList.map((c) => {
    const idxs = units.map((u, i) => (u.condoId === c.id ? i : -1)).filter((i) => i >= 0);
    const t = r3(idxs.reduce((s, i) => s + (cur[i] ?? 0), 0));
    const p = r3(idxs.reduce((s, i) => s + (prev[i] ?? 0), 0));
    const tariff = utility === 'water' ? (c.settings?.waterTariff ?? (condos.indexOf(c) === 0 ? 16.8 : null)) : null;
    const main = condos.indexOf(c) === 0 ? r3(t * 1.137) : null;
    return {
      id: c.id,
      name: c.name,
      units: idxs.length,
      meters: idxs.length,
      total: t,
      previous: p,
      variationPercent: pctCh(t, p),
      perUnitDaily: idxs.length ? r3(t / idxs.length / periodDays, 4) : null,
      tariff,
      cost: tariff ? r3(t * tariff, 2) : null,
      mainTotal: main,
      unaccounted: main !== null ? r3(main - t) : null,
      unaccountedPercent: main ? r3(((main - t) / main) * 100, 1) : null,
      billingDay: c.billingDay,
    };
  });
  const costs = condoRows.filter((c) => c.cost !== null);
  const leakLossDaily = r3(units.reduce((s, u) => s + (u.silent ? 0 : u.leakLh * 24 * factor), 0));

  const billingDay = condoId ? (condos.find((c) => c.id === condoId)?.billingDay ?? 1) : 1;
  const n = new Date(now);
  const cs = new Date(n.getFullYear(), n.getMonth(), billingDay);
  if (n.getDate() < billingDay) cs.setMonth(cs.getMonth() - 1);
  const ce = new Date(cs);
  ce.setMonth(ce.getMonth() + 1);
  const cycDays = daysIn(cs.getTime(), now);
  const toDate = units.reduce((s, u, i) => s + (u.silent ? 0 : cycDays.reduce((x, d) => x + dayValue(u, i, d) * frac(d, cs.getTime(), now), 0)), 0);
  const recent = units.reduce((s, u, i) => s + (u.silent ? 0 : daysIn(now - 14 * DAY, startDay(now)).reduce((x, d) => x + dayValue(u, i, d), 0)), 0) / 14;
  const elapsed = (now - cs.getTime()) / DAY;
  const totalDays = Math.round((ce.getTime() - cs.getTime()) / DAY);

  const reservoirs: AnalysisReservoir[] = reservoirNames
    .filter((r) => !condoId || condoList.some((c) => c.name === r.groupName))
    .map((r, i) => {
      const draining = r.name.includes('Torre B');
      const minL = draining ? 6 : 38 + 8 * noise(i, 3);
      const maxL = draining ? 27 : 86 + 6 * noise(i, 4);
      const outPerDay = r.capacityLiters * (0.9 + 0.8 * noise(i, 5));
      return {
        reservoirId: r.id,
        name: r.name,
        capacityLiters: r.capacityLiters,
        minLevelPercent: 20,
        levelPercent: r3(draining ? 14 : 55 + 20 * noise(i, 6), 1),
        status: draining ? 'esvaziando' : i % 2 ? 'enchendo' : 'estavel',
        hoursToMinimum: null,
        avgLevel: r3((minL + maxL) / 2, 1),
        minLevel: r3(minL, 1),
        maxLevel: r3(maxL, 1),
        hoursBelowMin: draining ? r3(periodDays * 24 * 0.41, 1) : 0,
        timeBelowMinPercent: draining ? 41 : 0,
        refills: Math.round(periodDays * (2 + (i % 3))),
        outflowLitersPerDay: Math.round(outPerDay),
        inflowLitersPerDay: Math.round(outPerDay * (draining ? 0.93 : 1.0)),
      };
    });

  return {
    generatedAt: new Date(now).toISOString(),
    period: { from: new Date(from).toISOString(), to: new Date(to).toISOString(), days: days.length },
    previousPeriod: { from: new Date(prevFrom).toISOString(), to: new Date(from).toISOString() },
    scope: { condominiumId: condoId, utility, unit: utility === 'energy' ? 'kWh' : 'm3' },
    kpis: {
      total: r3(total),
      previousTotal: r3(previousTotal),
      variationPercent: pctCh(total, previousTotal),
      dailyAverage: r3(total / periodDays),
      perUnitDaily: units.length ? r3(total / units.length / periodDays, 4) : null,
      peakDay: daily.reduce<{ date: string; value: number } | null>((b, d) => (d.value !== null && (!b || d.value > b.value) ? { date: d.date, value: d.value } : b), null),
      cost: costs.length ? r3(costs.reduce((s, c) => s + (c.cost ?? 0), 0), 2) : null,
      leakLossDaily,
      metersTotal: units.length,
      metersReporting: units.filter((u) => !u.silent).length,
      mainMeters: condoList.some((c) => condos.indexOf(c) === 0) ? 1 : 0,
    },
    forecast: { cycleStart: cs.toISOString(), cycleEnd: ce.toISOString(), billingDay, toDate: r3(toDate), recentDailyAverage: r3(recent), projected: r3(toDate + recent * Math.max(0, totalDays - elapsed)), elapsedDays: r3(elapsed, 1), totalDays },
    daily,
    hourlyProfile,
    heatmap,
    nightFlow,
    hourlyWindow: { from: new Date(Math.max(from, to - 35 * DAY)).toISOString(), to: new Date(to).toISOString() },
    ranking,
    condominiums: condoRows,
    reservoirs,
  };
}

import { num } from './format';
import type { Analysis } from './types';

export type Finding = { tone: 'critical' | 'warning' | 'good' | 'info'; text: string };

const DOW = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** Volume em texto: água abaixo de 1 m³ vira litros. */
export function vol(v: number | null | undefined, unit: string, digits = 1): string {
  if (v === null || v === undefined) return '—';
  if (unit === 'm3') return Math.abs(v) < 1 ? `${num(v * 1000, 0)} L` : `${num(v, digits)} m³`;
  return `${num(v, digits)} ${unit}`;
}

export function money(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: v >= 1000 ? 0 : 2 });
}

/** Conclusões em texto, na ordem do que mais importa. */
export function findings(a: Analysis): Finding[] {
  const out: Finding[] = [];
  const u = a.scope.unit;
  const k = a.kpis;

  const leaks = a.ranking.filter((r) => r.flags.includes('vazamento'));
  if (leaks.length) {
    const names = leaks.slice(0, 3).map((r) => r.unitLabel ?? r.code).join(', ');
    out.push({ tone: 'critical', text: `${leaks.length} ${leaks.length === 1 ? 'unidade tem' : 'unidades têm'} consumo contínuo de madrugada (${names}${leaks.length > 3 ? '…' : ''}). Perda estimada de ${vol(k.leakLossDaily, u)} por dia, ${vol(k.leakLossDaily * 30, u)} por mês.` });
  }

  for (const c of a.condominiums) {
    if (c.unaccountedPercent !== null && c.unaccountedPercent >= 10) {
      out.push({ tone: 'warning', text: `${c.name}: o medidor geral registrou ${num(c.unaccountedPercent, 1)}% a mais que a soma das unidades (${vol(c.unaccounted, u)} no período). Pode ser área comum, vazamento na prumada ou medidor de unidade com defeito.` });
    }
  }

  if (k.variationPercent !== null && Math.abs(k.variationPercent) >= 5) {
    const up = k.variationPercent > 0;
    out.push({ tone: up && k.variationPercent >= 15 ? 'warning' : up ? 'info' : 'good', text: `Consumo ${up ? 'subiu' : 'caiu'} ${num(Math.abs(k.variationPercent), 1)}% em relação ao período anterior (${vol(k.total, u)} contra ${vol(k.previousTotal, u)}).` });
  }

  const high = a.ranking.filter((r) => r.flags.includes('alto'));
  if (high.length) {
    const top = high[0];
    const totals = a.ranking.map((r) => r.total).filter((v): v is number => v !== null).sort((x, y) => x - y);
    const med = totals.length ? totals[Math.floor(totals.length / 2)] : 0;
    out.push({ tone: 'warning', text: `${top.unitLabel ?? top.code} consome ${med > 0 ? `${num((top.total ?? 0) / med, 1)}×` : 'muito mais que'} a unidade típica${high.length > 1 ? `; outras ${high.length - 1} também estão no dobro ou mais` : ''}.` });
  }

  const rose = a.ranking.filter((r) => r.flags.includes('subiu') && !r.flags.includes('alto'));
  if (rose.length) out.push({ tone: 'info', text: `${rose.length} ${rose.length === 1 ? 'unidade aumentou' : 'unidades aumentaram'} mais de 50% em relação ao período anterior: ${rose.slice(0, 3).map((r) => r.unitLabel ?? r.code).join(', ')}.` });

  if (a.forecast.projected !== null && a.forecast.totalDays) {
    out.push({ tone: 'info', text: `No ritmo dos últimos 14 dias, o ciclo atual deve fechar em ${vol(a.forecast.projected, u)} (já foram ${vol(a.forecast.toDate, u)} em ${num(a.forecast.elapsedDays, 0)} de ${a.forecast.totalDays} dias).` });
  }

  const peak = a.hourlyProfile.reduce<{ hour: number; v: number } | null>((b, p) => (p.weekday !== null && (!b || p.weekday > b.v) ? { hour: p.hour, v: p.weekday } : b), null);
  if (peak) out.push({ tone: 'info', text: `Horário de maior consumo nos dias úteis: ${peak.hour}h às ${peak.hour + 1}h.` });

  if (a.nightFlow.length >= 6) {
    const half = Math.floor(a.nightFlow.length / 2);
    const avg = (xs: { value: number }[]) => xs.reduce((s, x) => s + x.value, 0) / xs.length;
    const before = avg(a.nightFlow.slice(0, half));
    const after = avg(a.nightFlow.slice(half));
    if (before > 0 && after / before >= 1.3) out.push({ tone: 'warning', text: `A vazão mínima de madrugada subiu ${num((after / before - 1) * 100, 0)}% no período. Isso costuma indicar um vazamento começando.` });
  }

  if (a.kpis.peakDay) {
    const d = new Date(`${a.kpis.peakDay.date}T12:00:00`);
    out.push({ tone: 'info', text: `Dia de maior consumo: ${DOW[d.getDay()]}, ${d.toLocaleDateString('pt-BR')} (${vol(a.kpis.peakDay.value, u)}).` });
  }

  const silent = a.ranking.filter((r) => r.flags.includes('sem_leitura'));
  if (silent.length) out.push({ tone: 'warning', text: `${silent.length} ${silent.length === 1 ? 'medidor ficou' : 'medidores ficaram'} sem leitura no período, então o total pode estar menor do que o real.` });

  for (const r of a.reservoirs) {
    if (r.timeBelowMinPercent !== null && r.timeBelowMinPercent >= 5) out.push({ tone: 'warning', text: `${r.name} ficou abaixo do mínimo (${num(r.minLevelPercent, 0)}%) em ${num(r.timeBelowMinPercent, 1)}% do tempo.` });
  }
  return out;
}

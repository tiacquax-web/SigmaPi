import { CalendarRange } from 'lucide-react';
import { inputDate } from '../lib/format';
import { Segmented } from './ui';

export type PeriodPreset = 'cycle' | 'last' | '7d' | '30d' | '90d' | '12m' | 'custom';

export interface PeriodState {
  preset: PeriodPreset;
  from: string;
  to: string;
}

/** Início do ciclo de leitura que contém `d` (dia de corte do condomínio). */
export function cycleStartOf(d: Date, billingDay: number) {
  const day = Math.min(Math.max(billingDay || 1, 1), 28);
  const s = new Date(d.getFullYear(), d.getMonth(), day);
  if (d.getDate() < day) s.setMonth(s.getMonth() - 1);
  return s;
}

/**
 * Período em horário local. "Até" é inclusivo: o fim é a meia-noite do dia seguinte,
 * o mesmo instante em que o próximo período começa (nada é contado duas vezes).
 */
export function resolvePeriod(p: PeriodState, billingDay = 1, now = new Date()) {
  if (p.preset === 'cycle') return { from: cycleStartOf(now, billingDay), to: now };
  if (p.preset === 'last') {
    const to = cycleStartOf(now, billingDay);
    const from = new Date(to);
    from.setMonth(from.getMonth() - 1);
    return { from, to };
  }
  const back = { '7d': 7, '30d': 30, '90d': 90, '12m': 365 } as Record<string, number>;
  if (back[p.preset]) {
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back[p.preset]);
    return { from, to: now };
  }
  const [fy, fm, fd] = p.from.split('-').map(Number);
  const [ty, tm, td] = p.to.split('-').map(Number);
  const from = p.from ? new Date(fy, fm - 1, fd) : new Date(now.getFullYear(), now.getMonth(), 1);
  const toDay = p.to ? new Date(ty, tm - 1, td + 1) : now;
  return { from, to: toDay > now ? now : toDay };
}

export function initialPeriod(): PeriodState {
  const now = new Date();
  return { preset: 'cycle', from: inputDate(new Date(now.getFullYear(), now.getMonth(), 1)), to: inputDate(now) };
}

export function PeriodPicker({ value, onChange, billingDay = 1, extended = false }: { value: PeriodState; onChange: (v: PeriodState) => void; billingDay?: number; extended?: boolean }) {
  const r = resolvePeriod(value, billingDay);
  const lastDay = new Date(r.to.getTime() - 1);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Segmented
        value={value.preset}
        onChange={(preset) => onChange({ ...value, preset })}
        options={[
          ...(extended ? [{ value: '7d' as const, label: '7 dias' }] : []),
          { value: 'cycle', label: 'Ciclo atual' },
          { value: 'last', label: 'Ciclo anterior' },
          { value: '30d', label: '30 dias' },
          ...(extended ? [{ value: '90d' as const, label: '90 dias' }, { value: '12m' as const, label: '12 meses' }] : []),
          { value: 'custom', label: 'Escolher datas' },
        ]}
      />
      {value.preset === 'custom' ? (
        <div className="flex items-center gap-1.5 text-sm">
          <input className="input h-9 w-[150px]" type="date" aria-label="De" value={value.from} max={value.to || undefined} onChange={(e) => onChange({ ...value, from: e.target.value })} />
          <span className="text-ink-3">até</span>
          <input className="input h-9 w-[150px]" type="date" aria-label="Até" value={value.to} min={value.from || undefined} onChange={(e) => onChange({ ...value, to: e.target.value })} />
        </div>
      ) : (
        <span className="flex items-center gap-1.5 text-xs text-ink-2">
          <CalendarRange size={14} />
          {r.from.toLocaleDateString('pt-BR')} a {lastDay.toLocaleDateString('pt-BR')}
        </span>
      )}
    </div>
  );
}

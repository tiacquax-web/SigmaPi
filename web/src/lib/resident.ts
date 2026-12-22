import type { SessionUser } from './types';
import { date, num, unitText } from './format';

export type ResidentUtility = 'water' | 'gas' | 'energy';

/** Período em que a pessoa mora (ou morou) em uma unidade. */
export interface Stay {
  id: string;
  unitLabel: string;
  condominiumName: string;
  startsAt: string;
  endsAt: string | null;
  current: boolean;
  brand: { productName: string; logoUrl: string | null; primaryColor: string | null; supportEmail: string | null; supportPhone: string | null };
}

export interface Range {
  from: string;
  to: string;
}

export interface ResidentSummary {
  utility: ResidentUtility;
  unit: string;
  cycle: Range;
  from: string;
  consumption: number | null;
  lastReading: string | null;
  previous: number | null;
  dailyAverage: number | null;
  forecast: { volume: number; basis: 'ritmo' | 'media' } | null;
  cost: { current: number | null; forecast: number | null };
  goal: { value: number; status: 'ok' | 'forecast' | 'over' } | null;
  meters: { code: string; reading: { time: string; value: number } | null }[];
}

export interface ResidentHome {
  utilities: ResidentSummary[];
  alerts: { id: string; severity: 'info' | 'warning' | 'critical'; status: string; message: string; triggeredAt: string; resolvedAt: string | null }[];
  selfReading: { token: string; closesAt: string } | null;
}

export interface ResidentCycle {
  cycle: Range;
  range: Range | null;
  hasOlder: boolean;
  utilities: { utility: ResidentUtility; unit: string; consumption: number | null; days: { time: string; value: number }[]; swaps: unknown[] }[];
}

export interface ResidentHistory {
  utility: ResidentUtility;
  unit: string;
  cycles: { back: number; from: string; to: string; partial: boolean; consumption: number | null }[];
}

export interface ResidentBill {
  id: string;
  utility: ResidentUtility;
  reference: string;
  from: string;
  to: string;
  dueDate: string | null;
  consumption: number | null;
  unit: string;
  total: number;
  breakdown: { label: string; quantity: number | null; unitPrice: number | null; amount: number }[];
  estimated: boolean;
}

export interface ResidentReading {
  id: string;
  value: number | null;
  readAt: string;
  status: 'review' | 'accepted';
  source: string;
  hasPhoto: boolean;
  occurrence: string | null;
  meterCode: string;
  utility: ResidentUtility;
  unit: string;
}

export interface InviteInfo {
  brand: NonNullable<SessionUser['tenant']>;
  condominiumName: string;
  unitLabel: string;
  name: string | null;
  email: string | null;
  hasAccount: boolean;
}

/** Morador visto pelo gestor. */
export interface CondoResident {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  startsAt: string;
  endsAt: string | null;
  status: 'active' | 'invited' | 'expired' | 'ended';
  lastLoginAt: string | null;
  userId: string | null;
}

export interface CondoResidents {
  defaultSince: string;
  emailConfigured: boolean;
  units: { id: string; label: string; responsibleName: string | null; email: string | null; phone: string | null; residents: CondoResident[] }[];
}

const DAY = 86_400_000;

/** O fim do período é a meia-noite do dia seguinte: na tela, o último dia incluído. */
export const lastDay = (to: string) => date(new Date(Date.parse(to) - 1));
export const rangeText = (r: Range) => `${date(r.from)} a ${lastDay(r.to)}`;
/** 12/11 a 11/12, para listas estreitas. */
export const shortRange = (r: Range) => [date(r.from), lastDay(r.to)].map((d) => d.slice(0, 5)).join(' a ');
export const amount = (v: number | null, unit: string) => (v === null ? '—' : `${num(v, 2)} ${unitText(unit)}`);

/** Largura das barras da meta (0 a 100) e o recado ao lado dela. */
export function goalView(s: Pick<ResidentSummary, 'goal' | 'consumption' | 'forecast' | 'unit'>) {
  if (!s.goal) return null;
  const pct = (v: number | null | undefined) => Math.min(100, Math.max(0, ((v ?? 0) / s.goal!.value) * 100));
  const left = s.goal.value - (s.consumption ?? 0);
  const text = {
    over: `Você passou da meta em ${amount(-left, s.unit)}`,
    forecast: 'No ritmo atual, vai passar da meta',
    ok: s.consumption === null ? 'Ainda sem consumo neste ciclo' : `Faltam ${amount(left, s.unit)} para chegar à meta`,
  }[s.goal.status];
  return { used: pct(s.consumption), expected: pct(s.forecast?.volume), status: s.goal.status, text };
}

/** Sugestão de meta: 10% abaixo do costume da unidade no ciclo. Nulo sem histórico. */
export function suggestedGoal(s: Pick<ResidentSummary, 'cycle' | 'dailyAverage'>): number | null {
  if (!s.dailyAverage) return null;
  const v = ((s.dailyAverage * (Date.parse(s.cycle.to) - Date.parse(s.cycle.from))) / DAY) * 0.9;
  return v >= 10 ? Math.round(v) : Math.round(v * 10) / 10 || null;
}

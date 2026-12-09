import type { AlertCondition, DeviceKind, DeviceStatus, Role, Severity } from './types';

const nf = (digits: number) =>
  new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: digits });

export function num(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return nf(digits).format(v);
}

/** 1234567 → "1,2 mi"; 12345 → "12,3 mil". */
export function compact(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(v);
}

export function pct(v: number | null | undefined, digits = 0): string {
  return v === null || v === undefined ? '—' : `${num(v, digits)}%`;
}

export function dateTime(v: string | Date | null | undefined): string {
  if (!v) return '—';
  return new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

export function time(v: string | Date | null | undefined, seconds = false): string {
  if (!v) return '—';
  return new Date(v).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: seconds ? '2-digit' : undefined });
}

/** "há 3 min", "há 2 h", "há 5 dias". */
export function ago(v: string | Date | null | undefined, now = Date.now()): string {
  if (!v) return 'nunca';
  const s = Math.max(0, Math.round((now - new Date(v).getTime()) / 1000));
  if (s < 45) return 'agora';
  const m = Math.round(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return `há ${d} ${d === 1 ? 'dia' : 'dias'}`;
}

/** Horas em texto: 0,5 → "30 min"; 30 → "1 dia e 6 h". */
export function hours(h: number | null | undefined): string {
  if (h === null || h === undefined) return '—';
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 24) return `${num(h, 1)} h`;
  const d = Math.floor(h / 24);
  const r = Math.round(h - d * 24);
  return `${d} ${d === 1 ? 'dia' : 'dias'}${r ? ` e ${r} h` : ''}`;
}

export function liters(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return v >= 10000 ? `${num(v / 1000, 1)} m³` : `${num(v, 0)} L`;
}

export const kindLabel: Record<DeviceKind, string> = {
  meter: 'Medidor',
  reservoir: 'Reservatório',
  gateway: 'Gateway',
  other: 'Outro',
};

export const statusLabel: Record<DeviceStatus, string> = {
  online: 'Online',
  offline: 'Offline',
  unknown: 'Sem dados',
};

export const severityLabel: Record<Severity, string> = {
  info: 'Informativo',
  warning: 'Atenção',
  critical: 'Crítico',
};

export const alertStatusLabel = { open: 'Aberto', acknowledged: 'Reconhecido', resolved: 'Resolvido' } as const;

export const roleLabel: Record<Role, string> = {
  viewer: 'Leitura',
  operator: 'Operador',
  admin: 'Administrador',
};

export const conditionLabel: Record<AlertCondition, string> = {
  gt: 'maior que',
  gte: 'maior ou igual a',
  lt: 'menor que',
  lte: 'menor ou igual a',
  eq: 'igual a',
  neq: 'diferente de',
  no_data: 'sem dados por (s)',
};

export const metricLabel: Record<string, string> = {
  volume: 'Volume acumulado',
  flow: 'Vazão',
  energy: 'Energia acumulada',
  power: 'Potência',
  level_cm: 'Nível (cm)',
  level_percent: 'Nível (%)',
  pressure: 'Pressão',
  temperature: 'Temperatura',
  battery: 'Bateria',
  signal: 'Sinal',
};

export const metricUnit: Record<string, string> = {
  volume: 'm³',
  flow: 'm³/h',
  energy: 'kWh',
  power: 'kW',
  level_cm: 'cm',
  level_percent: '%',
  pressure: 'bar',
  temperature: '°C',
  battery: '%',
  signal: 'dBm',
};

export const utilityLabel = { water: 'Água', energy: 'Energia', gas: 'Gás' } as const;

export function metricName(m: string) {
  return metricLabel[m] ?? m;
}

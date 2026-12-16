import type { TankProps } from '../components/Tank';
import type { Reservoir, ReservoirForecast } from './types';

export type Band = 'critical' | 'low' | 'normal' | 'high' | 'overflow' | 'unknown';

/** Faixa do reservatório (o servidor manda `band`; versões antigas só `status`). */
export function bandOf(r: Reservoir): Band {
  const b = r.state?.band;
  if (b) return b;
  const s = r.state?.status;
  return s === 'low' ? 'low' : s === 'high' ? 'high' : s === 'normal' ? 'normal' : 'unknown';
}

const DEFAULT_LABEL: Record<Band, string> = {
  critical: 'Nível crítico',
  low: 'Nível baixo',
  normal: 'Normal',
  high: 'Nível alto',
  overflow: 'Risco de transbordo',
  unknown: 'Sem leitura',
};

/** Nome da faixa: o configurado (ex.: o da Metam, "CUIDADO TRANSBORDO") ou o padrão. */
export function bandLabel(r: Reservoir, band = bandOf(r)): string {
  const custom = band === 'normal' || band === 'unknown' ? null : r.settings?.labels?.[band];
  if (!custom) return DEFAULT_LABEL[band];
  // Os nomes da Metam vêm em maiúsculas: deixa só a primeira letra maiúscula.
  const t = custom.trim();
  return t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLowerCase() : t;
}

export function bandTone(band: Band): 'critical' | 'warning' | 'good' | 'muted' {
  return band === 'critical' || band === 'overflow' ? 'critical' : band === 'low' || band === 'high' ? 'warning' : band === 'normal' ? 'good' : 'muted';
}

/** Enchendo/esvaziando: a tendência do provedor (Metam) ou a previsão do SigmaPi. */
export function flowOf(r: Reservoir, f?: ReservoirForecast): 'enchendo' | 'esvaziando' | null {
  const t = r.providerData?.trend;
  if (t === 'up') return 'enchendo';
  if (t === 'down') return 'esvaziando';
  if (t === 'neutral') return null;
  return f?.status === 'enchendo' ? 'enchendo' : f?.status === 'esvaziando' ? 'esvaziando' : null;
}

/** Sem comunicação com o equipamento (informado pelo provedor). */
export function isOffline(r: Reservoir): boolean {
  return r.providerData?.communicating === false;
}

export function tankPropsOf(r: Reservoir, f?: ReservoirForecast): TankProps {
  const s = r.settings ?? {};
  return {
    level: r.state?.levelPercent ?? null,
    min: r.minLevelPercent,
    max: r.maxLevelPercent,
    critical: s.criticalLevelPercent ?? null,
    overflow: s.overflowLevelPercent ?? null,
    fireReserve: s.fireReservePercent ?? null,
    shape: s.shape ?? 'cilindro',
    flow: flowOf(r, f),
    offline: isOffline(r),
  };
}

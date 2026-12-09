import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { Alert, AlertStatus, Connection, Device, LatestReading, Meter, Overview, Paged, Reservoir } from './types';

/** Atualização automática: o painel fica aberto 24h numa TV ou monitor. */
const LIVE = { refetchInterval: 30_000 };

export const useOverview = () => useQuery({ queryKey: ['overview'], queryFn: () => api.get<Overview>('/admin/insights/overview'), ...LIVE });

export const useDevices = (enabled = true) =>
  useQuery({ queryKey: ['devices'], queryFn: () => api.get<Paged<Device>>('/admin/devices', { limit: 1000 }), ...LIVE, select: (d) => d.items, enabled });

export const useFleetLatest = () =>
  useQuery({ queryKey: ['fleet-latest'], queryFn: () => api.get<LatestReading[]>('/admin/readings/latest'), ...LIVE });

export const useMeters = () => useQuery({ queryKey: ['meters'], queryFn: () => api.get<Meter[]>('/admin/meters') });

export const useReservoirs = () => useQuery({ queryKey: ['reservoirs'], queryFn: () => api.get<Reservoir[]>('/admin/reservoirs'), ...LIVE });

export const useConnections = () => useQuery({ queryKey: ['connections'], queryFn: () => api.get<Connection[]>('/admin/connections') });

export const useAlerts = (status?: AlertStatus, extra?: Record<string, string | undefined>, enabled = true) =>
  useQuery({
    enabled,
    queryKey: ['alerts', status ?? 'all', extra ?? {}],
    queryFn: () => api.get<Paged<Alert>>('/admin/alerts', { status, limit: 200, ...extra }),
    ...LIVE,
  });

/** Índice id → dispositivo, para mostrar nomes em alertas e listas. */
export function useDeviceIndex() {
  const { data } = useDevices();
  return new Map((data ?? []).map((d) => [d.id, d]));
}

/** Última leitura por dispositivo/métrica. */
export function latestIndex(list: LatestReading[] | undefined) {
  const m = new Map<string, LatestReading>();
  for (const r of list ?? []) m.set(`${r.deviceId}|${r.metric}`, r);
  return m;
}

/** Pior severidade de alerta não resolvido por dispositivo. */
export function useWorstAlerts() {
  const open = useAlerts('open');
  const ack = useAlerts('acknowledged');
  const rank = { info: 1, warning: 2, critical: 3 } as const;
  const m = new Map<string, 'critical' | 'warning' | 'info'>();
  for (const a of [...(open.data?.items ?? []), ...(ack.data?.items ?? [])]) {
    if (!a.deviceId) continue;
    const cur = m.get(a.deviceId);
    if (!cur || rank[a.severity] > rank[cur]) m.set(a.deviceId, a.severity);
  }
  return m;
}

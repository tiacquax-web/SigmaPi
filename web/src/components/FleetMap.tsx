import { useEffect } from 'react';
import { CircleMarker, MapContainer, TileLayer, Tooltip, useMap } from 'react-leaflet';
import { useNavigate } from 'react-router';
import { kindLabel, statusLabel } from '../lib/format';
import type { Device } from '../lib/types';

export interface MapMarker {
  device: Device;
  tone: 'good' | 'critical' | 'warning' | 'muted';
  detail?: string;
}

const color = { good: 'var(--good)', critical: 'var(--critical)', warning: 'var(--warning)', muted: 'var(--ink-3)' };

function FitBounds({ points }: { points: [number, number][] }) {
  const map = useMap();
  const key = points.map((p) => p.join(',')).join('|');
  useEffect(() => {
    if (!points.length) return;
    map.fitBounds(points, { padding: [40, 40], maxZoom: 15 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map]);
  return null;
}

/** Mapa da frota: cor = situação (ok, alerta, offline). Clique abre o dispositivo. */
export function FleetMap({ markers, height = 360, focus }: { markers: MapMarker[]; height?: number | string; focus?: string }) {
  const navigate = useNavigate();
  const order = { muted: 0, good: 1, warning: 2, critical: 3 };
  const located = markers.filter((m) => m.device.location?.latitude !== undefined && m.device.location?.longitude !== undefined).sort((a, b) => order[a.tone] - order[b.tone]);
  const points = located.map((m) => [m.device.location!.latitude!, m.device.location!.longitude!] as [number, number]);
  return (
    <div style={{ height }} className="relative">
      <MapContainer center={[-23.56, -46.65]} zoom={11} style={{ height: '100%', width: '100%' }} scrollWheelZoom attributionControl={false}>
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} />
        <FitBounds points={points} />
        {located.map((m) => {
          const c = color[m.tone];
          const selected = focus === m.device.id;
          return (
            <CircleMarker
              key={m.device.id}
              center={[m.device.location!.latitude!, m.device.location!.longitude!]}
              radius={selected ? 11 : m.tone === 'critical' ? 9 : 7}
              pathOptions={{ color: 'var(--surface)', weight: 2, fillColor: c, fillOpacity: 0.95 }}
              eventHandlers={{ click: () => navigate(`/dispositivos/${m.device.id}`) }}
            >
              <Tooltip direction="top" offset={[0, -6]}>
                <div className="text-xs">
                  <div className="font-semibold">{m.device.name}</div>
                  <div>
                    {kindLabel[m.device.kind]} · {statusLabel[m.device.status]}
                  </div>
                  {m.detail && <div className="mt-0.5">{m.detail}</div>}
                </div>
              </Tooltip>
            </CircleMarker>
          );
        })}
      </MapContainer>
      {!located.length && (
        <div className="absolute inset-0 z-[500] grid place-items-center bg-surface/80 text-center text-sm text-ink-2">
          <div className="max-w-xs">Nenhum dispositivo com coordenadas ainda. Informe latitude e longitude na página do dispositivo.</div>
        </div>
      )}
    </div>
  );
}

export function MapLegend() {
  return (
    <div className="flex flex-wrap items-center gap-4 text-xs text-ink-2">
      {(
        [
          ['good', 'Normal'],
          ['warning', 'Atenção'],
          ['critical', 'Crítico / offline'],
          ['muted', 'Sem dados'],
        ] as const
      ).map(([k, l]) => (
        <span key={k} className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: color[k] }} />
          {l}
        </span>
      ))}
    </div>
  );
}

/** Define a cor de cada dispositivo a partir de status e alertas abertos. */
export function toneFor(device: Device, worstAlert?: 'critical' | 'warning' | 'info'): MapMarker['tone'] {
  if (device.status === 'offline' || worstAlert === 'critical') return 'critical';
  if (worstAlert === 'warning') return 'warning';
  if (device.status === 'unknown') return 'muted';
  return 'good';
}

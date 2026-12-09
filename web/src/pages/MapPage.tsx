import clsx from 'clsx';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { FleetMap, MapLegend, toneFor } from '../components/FleetMap';
import { PageHeader, Segmented, StatusPill } from '../components/ui';
import { ago, kindLabel, pct } from '../lib/format';
import { latestIndex, useDevices, useFleetLatest, useWorstAlerts } from '../lib/queries';
import type { DeviceKind } from '../lib/types';

export function MapPage() {
  const { data: devices } = useDevices();
  const { data: latest } = useFleetLatest();
  const worst = useWorstAlerts();
  const [kind, setKind] = useState<'all' | DeviceKind>('all');
  const [focus, setFocus] = useState<string>();
  const li = latestIndex(latest);

  const list = useMemo(() => (devices ?? []).filter((d) => kind === 'all' || d.kind === kind), [devices, kind]);
  const markers = list.map((d) => {
    const lv = li.get(`${d.id}|level_percent`);
    const fl = li.get(`${d.id}|flow`);
    return { device: d, tone: toneFor(d, worst.get(d.id)), detail: lv ? `Nível ${pct(lv.value)}` : fl ? `Vazão ${fl.value.toFixed(2)} m³/h` : undefined };
  });
  const sites = useMemo(() => {
    const m = new Map<string, typeof markers>();
    for (const mk of markers) {
      const s = mk.device.location?.site ?? 'Sem local';
      m.set(s, [...(m.get(s) ?? []), mk]);
    }
    return [...m].sort((a, b) => a[0].localeCompare(b[0]));
  }, [markers]);

  return (
    <>
      <PageHeader
        title="Mapa"
        subtitle="Onde está cada dispositivo e como ele está agora."
        actions={
          <Segmented
            value={kind}
            onChange={setKind}
            options={[
              { value: 'all', label: 'Todos' },
              { value: 'meter', label: 'Medidores' },
              { value: 'reservoir', label: 'Reservatórios' },
              { value: 'gateway', label: 'Gateways' },
            ]}
          />
        }
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_340px]">
        <div className="card p-3">
          <FleetMap markers={markers} height="calc(100vh - 230px)" focus={focus} />
          <div className="px-2 pt-3">
            <MapLegend />
          </div>
        </div>
        <div className="card scroll-thin max-h-[calc(100vh-180px)] overflow-y-auto">
          {sites.map(([site, items]) => (
            <div key={site}>
              <div className="sticky top-0 z-10 border-b border-line bg-surface px-4 py-2.5 text-xs font-semibold text-ink-2">
                {site} <span className="font-normal text-ink-3">· {items.length}</span>
              </div>
              {items.map(({ device: d, tone }) => (
                <Link
                  key={d.id}
                  to={`/dispositivos/${d.id}`}
                  onMouseEnter={() => setFocus(d.id)}
                  onMouseLeave={() => setFocus(undefined)}
                  className="flex items-center gap-3 border-b border-line px-4 py-2.5 hover:bg-surface-2"
                >
                  <span className={clsx('h-2 w-2 shrink-0 rounded-full', tone === 'good' && 'bg-good', tone === 'critical' && 'bg-critical', tone === 'warning' && 'bg-warning', tone === 'muted' && 'bg-ink-3')} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px]">{d.name}</div>
                    <div className="text-[11px] text-ink-3">
                      {kindLabel[d.kind]} · {ago(d.lastSeenAt)}
                    </div>
                  </div>
                  <StatusPill status={d.status} />
                </Link>
              ))}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

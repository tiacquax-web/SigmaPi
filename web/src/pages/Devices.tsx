import { Cpu } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Empty, PageHeader, Segmented, Spinner, StatusPill, Tag } from '../components/ui';
import { ago, kindLabel, metricName, metricUnit, num } from '../lib/format';
import { latestIndex, useConnections, useDevices, useFleetLatest, useWorstAlerts } from '../lib/queries';
import type { DeviceStatus } from '../lib/types';

export function DevicesPage() {
  const { data: devices, isLoading } = useDevices();
  const { data: latest } = useFleetLatest();
  const { data: conns } = useConnections();
  const worst = useWorstAlerts();
  const navigate = useNavigate();
  const [status, setStatus] = useState<'all' | DeviceStatus>('all');
  const [conn, setConn] = useState('');
  const [q, setQ] = useState('');
  const li = latestIndex(latest);
  const connName = new Map((conns ?? []).map((c) => [c.id, c.name]));

  const list = useMemo(
    () =>
      (devices ?? []).filter(
        (d) =>
          (status === 'all' || d.status === status) &&
          (!conn || d.connectionId === conn) &&
          (!q || `${d.name} ${d.externalId} ${d.location?.site ?? ''}`.toLowerCase().includes(q.toLowerCase())),
      ),
    [devices, status, conn, q],
  );

  const mainMetric = (id: string, kind: string) => {
    const order = kind === 'reservoir' ? ['level_percent', 'level_cm'] : kind === 'gateway' ? ['signal'] : ['flow', 'power', 'volume', 'energy'];
    for (const m of order) {
      const r = li.get(`${id}|${m}`);
      if (r) return r;
    }
    return null;
  };

  return (
    <>
      <PageHeader title="Dispositivos" subtitle="Todos os equipamentos recebidos das integrações, com a última comunicação." />
      <div className="card">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
          <input className="input h-9 max-w-xs" placeholder="Filtrar por nome, ID ou local" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="input h-9 max-w-[240px]" value={conn} onChange={(e) => setConn(e.target.value)}>
            <option value="">Todas as integrações</option>
            {conns?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <div className="ml-auto">
            <Segmented
              value={status}
              onChange={setStatus}
              options={[
                { value: 'all', label: `Todos (${devices?.length ?? 0})` },
                { value: 'online', label: 'Online' },
                { value: 'offline', label: 'Offline' },
                { value: 'unknown', label: 'Sem dados' },
              ]}
            />
          </div>
        </div>
        {isLoading ? (
          <Spinner />
        ) : !list.length ? (
          <Empty icon={<Cpu size={28} />} title="Nenhum dispositivo encontrado">
            Os dispositivos aparecem sozinhos quando a primeira leitura chega de uma integração.
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Dispositivo</th>
                  <th>Tipo</th>
                  <th>Integração</th>
                  <th>Última medição</th>
                  <th>Situação</th>
                  <th>Última comunicação</th>
                </tr>
              </thead>
              <tbody>
                {list.map((d) => {
                  const m = mainMetric(d.id, d.kind);
                  const w = worst.get(d.id);
                  return (
                    <tr key={d.id} className="clickable" onClick={() => navigate(`/dispositivos/${d.id}`)}>
                      <td>
                        <div className="font-medium">{d.name}</div>
                        <div className="text-xs text-ink-3">
                          {d.externalId}
                          {d.location?.site ? ` · ${d.location.site}` : ''}
                        </div>
                      </td>
                      <td>
                        <Tag>{kindLabel[d.kind]}</Tag>
                      </td>
                      <td className="text-ink-2">{connName.get(d.connectionId) ?? '—'}</td>
                      <td className="tabular">
                        {m ? (
                          <>
                            {num(m.value, 2)} <span className="text-xs text-ink-2">{metricUnit[m.metric] ?? m.unit}</span>
                            <div className="text-[11px] text-ink-3">{metricName(m.metric)}</div>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        <div className="flex items-center gap-2">
                          <StatusPill status={d.status} />
                          {w && w !== 'info' && <span className={w === 'critical' ? 'text-xs text-critical' : 'text-xs text-warning'}>● alerta</span>}
                        </div>
                      </td>
                      <td className="text-ink-2">{ago(d.lastSeenAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

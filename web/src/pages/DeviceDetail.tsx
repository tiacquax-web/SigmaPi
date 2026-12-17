import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, MapPin, Pencil, Radio } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { BarsChart, TimeSeriesChart, TsPoint } from '../components/charts';
import { Tank } from '../components/Tank';
import { tankPropsOf } from '../lib/reservoir';
import { MetamPanel } from '../components/MetamPanel';
import { PatternCard } from '../components/PatternCard';
import { AlertStatusBadge, Card, Empty, ErrorBox, Field, Modal, PageHeader, Segmented, SeverityBadge, Spinner, StatusPill, Tag, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, dateTime, hours, kindLabel, liters, metricName, metricUnit, num, pct, time } from '../lib/format';
import { useAlerts, useConnections, useMeters, useReservoirs } from '../lib/queries';
import { useReadingStream } from '../lib/realtime';
import type { Bucket, Device, DeviceKind, LatestReading, RawReading, ReservoirForecast, SeriesPoint } from '../lib/types';

const PERIODS = {
  '6h': { ms: 6 * 3600_000, bucket: '5 minutes' as Bucket, label: '6 h' },
  '24h': { ms: 24 * 3600_000, bucket: '15 minutes' as Bucket, label: '24 h' },
  '7d': { ms: 7 * 24 * 3600_000, bucket: '1 hour' as Bucket, label: '7 dias' },
  '30d': { ms: 30 * 24 * 3600_000, bucket: '1 day' as Bucket, label: '30 dias' },
};
type PeriodKey = keyof typeof PERIODS;
const TOTALIZERS = new Set(['volume', 'energy']);
const rank = (m: string) => {
  const i = METRIC_ORDER.indexOf(m);
  return i < 0 ? 99 : i;
};
const METRIC_ORDER = ['level_percent', 'flow', 'volume', 'power', 'energy', 'level_cm', 'pressure', 'temperature', 'battery', 'signal'];

export function DeviceDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const { data: device, error } = useQuery({ queryKey: ['device', id], queryFn: () => api.get<Device>(`/admin/devices/${id}`), refetchInterval: 30_000 });
  const { data: latestInit } = useQuery({ queryKey: ['device-latest', id], queryFn: () => api.get<LatestReading[]>(`/admin/devices/${id}/readings/latest`) });
  const { data: conns } = useConnections();
  const { data: meters } = useMeters();
  const { data: reservoirs } = useReservoirs();
  const { data: alerts } = useAlerts(undefined, { deviceId: id });
  const [latest, setLatest] = useState<Map<string, LatestReading & { fresh?: number }>>(new Map());
  const [metric, setMetric] = useState<string>();
  const [period, setPeriod] = useState<PeriodKey>('24h');
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (latestInit) setLatest(new Map(latestInit.map((l) => [l.metric, l])));
  }, [latestInit]);

  useReadingStream((r) => {
    setLatest((m) => new Map(m).set(r.metric, { ...r, unit: r.unit ?? null, fresh: Date.now() }));
  }, id);

  const metrics = useMemo(() => [...latest.keys()].sort((a, b) => rank(a) - rank(b)), [latest]);
  const selected = metric ?? metrics[0];
  const meter = meters?.find((m) => m.deviceId === id);
  const reservoir = reservoirs?.find((r) => r.deviceId === id);

  if (error) return <ErrorBox error={error} />;
  if (!device) return <Spinner />;

  return (
    <>
      <Link to="/dispositivos" className="mb-3 inline-flex items-center gap-1 text-xs text-ink-2 hover:text-ink">
        <ArrowLeft size={14} /> Dispositivos
      </Link>
      <PageHeader
        title={device.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusPill status={device.status} />
            <Tag>{kindLabel[device.kind]}</Tag>
            <span>ID {device.externalId}</span>
            <span>{conns?.find((c) => c.id === device.connectionId)?.name}</span>
            {device.location?.site && (
              <span className="inline-flex items-center gap-1">
                <MapPin size={13} />
                {device.location.site}
              </span>
            )}
            <span>Última comunicação {ago(device.lastSeenAt)}</span>
          </span>
        }
        actions={
          can('admin') && (
            <button className="btn" onClick={() => setEditing(true)}>
              <Pencil size={14} /> Editar
            </button>
          )
        }
      />

      {reservoir && <ReservoirPanel reservoirId={reservoir.id} />}
      {meter && (
        <div className="mb-4 flex flex-wrap gap-x-6 gap-y-1 rounded-xl border border-line bg-surface px-5 py-3 text-sm">
          <span>
            <span className="text-ink-3">Medidor</span> <span className="font-medium">{meter.code}</span>
          </span>
          {meter.consumerUnit && (
            <span>
              <span className="text-ink-3">Unidade consumidora</span> {meter.consumerUnit}
            </span>
          )}
          {meter.groupName && (
            <span>
              <span className="text-ink-3">Grupo</span> {meter.groupName}
            </span>
          )}
          <span>
            <span className="text-ink-3">Multiplicador</span> {num(meter.multiplier, 4)}
          </span>
        </div>
      )}

      {!metrics.length ? (
        <Card>
          <Empty icon={<Radio size={26} />} title="Ainda sem leituras deste dispositivo" />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {metrics.map((m) => {
              const r = latest.get(m)!;
              return (
                <button
                  key={`${m}-${r.fresh ?? 0}`}
                  onClick={() => setMetric(m)}
                  className={`card p-4 text-left transition ${selected === m ? 'ring-2 ring-accent' : 'hover:border-line-strong'} ${r.fresh ? 'flash' : ''}`}
                >
                  <div className="text-xs text-ink-2">{metricName(m)}</div>
                  <div className="tabular mt-1.5 text-xl font-semibold">
                    {num(r.value, TOTALIZERS.has(m) ? 1 : 2)} <span className="text-xs font-normal text-ink-2">{metricUnit[m] ?? r.unit}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-ink-3">{time(r.time, true)}</div>
                </button>
              );
            })}
          </div>

          <Card
            className="mt-4"
            title={TOTALIZERS.has(selected) ? `Consumo por período · ${metricName(selected)}` : metricName(selected)}
            actions={
              <Segmented
                value={period}
                onChange={setPeriod}
                options={(Object.keys(PERIODS) as PeriodKey[]).map((k) => ({ value: k, label: PERIODS[k].label }))}
              />
            }
          >
            <SeriesView
              deviceId={id}
              metric={selected}
              period={period}
              refs={
                reservoir && selected === 'level_percent'
                  ? [
                      { y: reservoir.minLevelPercent, label: `mín. ${reservoir.minLevelPercent}%`, tone: 'critical' },
                      { y: reservoir.maxLevelPercent, label: `máx. ${reservoir.maxLevelPercent}%`, tone: 'warning' },
                    ]
                  : []
              }
            />
          </Card>
        </>
      )}

      {(meter || reservoir) && (
        <div className="mt-4">
          <PatternCard deviceId={id} />
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Alertas deste dispositivo" bodyClass="p-0">
          {!alerts?.items.length ? (
            <Empty title="Nenhum alerta registrado" />
          ) : (
            <ul className="divide-y divide-line">
              {alerts.items.slice(0, 10).map((a) => (
                <li key={a.id} className="flex items-start gap-3 px-5 py-3">
                  <SeverityBadge severity={a.severity} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm">{a.message}</div>
                    <div className="text-xs text-ink-3">{dateTime(a.triggeredAt)}</div>
                  </div>
                  <AlertStatusBadge status={a.status} />
                </li>
              ))}
            </ul>
          )}
        </Card>
        <RecentReadings deviceId={id} />
      </div>

      {can('admin') && device.metadata?.provider === 'metam' && <MetamPanel deviceId={id} />}

      {editing && <EditDevice device={device} onClose={() => setEditing(false)} />}
    </>
  );
}

function SeriesView({ deviceId, metric, period, refs }: { deviceId: string; metric: string; period: PeriodKey; refs: { y: number; label: string; tone: 'critical' | 'warning' }[] }) {
  const p = PERIODS[period];
  const { data, isLoading } = useQuery({
    queryKey: ['series', deviceId, metric, period],
    queryFn: () => {
      const to = new Date();
      return api.get<SeriesPoint[]>(`/admin/devices/${deviceId}/readings`, {
        metric,
        bucket: p.bucket,
        from: new Date(to.getTime() - p.ms).toISOString(),
        to: to.toISOString(),
      });
    },
    refetchInterval: 60_000,
  });
  if (isLoading) return <Spinner />;
  if (!data?.length) return <Empty title="Sem dados no período" />;
  const unit = metricUnit[metric];
  if (TOTALIZERS.has(metric)) {
    const bars = data.slice(1).map((d, i) => ({ t: Date.parse(d.time), v: Math.max(0, d.last - data[i].last) }));
    const total = bars.reduce((s, b) => s + b.v, 0);
    return (
      <>
        <div className="mb-3 text-sm text-ink-2">
          Total no período: <span className="tabular font-semibold text-ink">{num(total, 2)}</span> {unit}
        </div>
        <BarsChart data={bars} unit={unit} height={280} />
      </>
    );
  }
  const points: TsPoint[] = data.map((d) => ({ t: Date.parse(d.time), v: d.avg, min: d.min, max: d.max }));
  return <TimeSeriesChart data={points} unit={unit} height={300} refLines={refs} domain={metric === 'level_percent' ? [0, 100] : undefined} />;
}

function ReservoirPanel({ reservoirId }: { reservoirId: string }) {
  const { data: reservoirs } = useReservoirs();
  const { data: fc } = useQuery({ queryKey: ['forecast'], queryFn: () => api.get<ReservoirForecast[]>('/admin/insights/reservoir-forecast'), refetchInterval: 60_000 });
  const r = reservoirs?.find((x) => x.id === reservoirId);
  const f = fc?.find((x) => x.reservoirId === reservoirId);
  if (!r) return null;
  return (
    <div className="card mb-4 flex flex-wrap items-center gap-8 p-5">
      <Tank {...tankPropsOf(r, f)} size="lg" marks />
      <div className="grid flex-1 grid-cols-2 gap-6 md:grid-cols-4">
        <Kpi label="Nível agora" value={pct(r.state?.levelPercent, 1)} tone={r.state?.status === 'low' ? 'critical' : undefined} />
        <Kpi label="Volume" value={liters(r.state?.volumeLiters)} sub={`de ${liters(r.capacityLiters)}`} />
        <Kpi
          label="Tendência"
          value={f?.trendPercentPerHour !== null && f?.trendPercentPerHour !== undefined ? `${f.trendPercentPerHour > 0 ? '+' : ''}${num(f.trendPercentPerHour, 1)}%/h` : '—'}
          sub={f?.trendLitersPerHour ? `${f.trendLitersPerHour > 0 ? '+' : ''}${num(f.trendLitersPerHour, 0)} L/h` : undefined}
        />
        <Kpi
          label="Autonomia"
          value={
            f?.hoursToMinimum !== null && f?.hoursToMinimum !== undefined
              ? hours(f.hoursToMinimum)
              : r.state?.status === 'low'
                ? 'Abaixo do mínimo'
                : f?.status === 'enchendo'
                  ? 'Enchendo'
                  : f?.status === 'esvaziando'
                    ? 'Esvaziando'
                    : 'Estável'
          }
          tone={r.state?.status === 'low' ? 'critical' : undefined}
          sub={f?.hoursToEmpty ? `vazio em ${hours(f.hoursToEmpty)}` : `mínimo ${r.minLevelPercent}% · máximo ${r.maxLevelPercent}%`}
        />
      </div>
    </div>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'critical' }) {
  return (
    <div>
      <div className="text-xs text-ink-2">{label}</div>
      <div className={`tabular mt-1 text-2xl font-semibold ${tone === 'critical' ? 'text-critical' : ''}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-ink-3">{sub}</div>}
    </div>
  );
}

function RecentReadings({ deviceId }: { deviceId: string }) {
  const { data } = useQuery({
    queryKey: ['raw', deviceId],
    queryFn: () => api.get<RawReading[]>(`/admin/devices/${deviceId}/readings`, { from: new Date(Date.now() - 6 * 3600_000).toISOString() }),
    refetchInterval: 30_000,
  });
  return (
    <Card title="Leituras recentes (6 h)" bodyClass="p-0">
      {!data ? (
        <Spinner />
      ) : !data.length ? (
        <Empty title="Sem leituras nas últimas 6 horas" />
      ) : (
        <div className="scroll-thin max-h-[360px] overflow-y-auto">
          <table className="table">
            <thead className="sticky top-0 bg-surface">
              <tr>
                <th>Horário</th>
                <th>Métrica</th>
                <th className="text-right">Valor</th>
              </tr>
            </thead>
            <tbody>
              {data.slice(0, 120).map((r, i) => (
                <tr key={i}>
                  <td className="tabular text-ink-2">{dateTime(r.time)}</td>
                  <td>{metricName(r.metric)}</td>
                  <td className="tabular text-right">
                    {num(r.value, 3)} <span className="text-xs text-ink-3">{metricUnit[r.metric] ?? r.unit}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function EditDevice({ device, onClose }: { device: Device; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(device.name);
  const [kind, setKind] = useState<DeviceKind>(device.kind);
  const [lat, setLat] = useState(device.location?.latitude?.toString() ?? '');
  const [lng, setLng] = useState(device.location?.longitude?.toString() ?? '');
  const [site, setSite] = useState(device.location?.site ?? '');
  const [address, setAddress] = useState(device.location?.address ?? '');
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/admin/devices/${device.id}`, {
        name,
        kind,
        location: {
          ...(device.location ?? {}),
          site: site || undefined,
          address: address || undefined,
          latitude: lat ? Number(lat.replace(',', '.')) : undefined,
          longitude: lng ? Number(lng.replace(',', '.')) : undefined,
        },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['device', device.id] });
      void qc.invalidateQueries({ queryKey: ['devices'] });
      toast('Dispositivo atualizado');
      onClose();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  return (
    <Modal
      title="Editar dispositivo"
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
            Salvar
          </button>
        </>
      }
    >
      <Field label="Nome">
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Tipo">
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value as DeviceKind)}>
          {Object.entries(kindLabel).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Local (condomínio, planta, setor)">
        <input className="input" value={site} onChange={(e) => setSite(e.target.value)} />
      </Field>
      <Field label="Endereço">
        <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Latitude" hint="Ex.: -23,5613">
          <input className="input" value={lat} onChange={(e) => setLat(e.target.value)} />
        </Field>
        <Field label="Longitude" hint="Ex.: -46,6565">
          <input className="input" value={lng} onChange={(e) => setLng(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

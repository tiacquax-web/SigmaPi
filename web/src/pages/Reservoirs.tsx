import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, BarChart3, Droplets, Pencil, Plus, Trash2, TrendingDown, TrendingUp, Waves, WifiOff } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { BarsChart, TimeSeriesChart, type TsPoint } from '../components/charts';
import { ConsumptionCompare } from '../components/ConsumptionCompare';
import { DevicePicker } from '../components/DevicePicker';
import { RelaySwitches, useMetamConfig } from '../components/MetamPanel';
import { Tank, type TankShape } from '../components/Tank';
import { Empty, Field, Modal, PageHeader, Segmented, Spinner, Tag, Toggle, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, dateTime, hours, liters, num, pct } from '../lib/format';
import { useReservoirs } from '../lib/queries';
import { bandLabel, bandOf, bandTone, flowOf, isOffline, tankPropsOf, type Band } from '../lib/reservoir';
import type { Reservoir, ReservoirForecast, SeriesPoint } from '../lib/types';
import { useCondos } from './Condominiums';

type Filter = 'all' | 'attention' | 'falling' | 'offline';

const TONE_CLASS: Record<ReturnType<typeof bandTone>, string> = {
  critical: 'bg-critical/12 text-critical',
  warning: 'bg-warning/15 text-[color-mix(in_oklab,var(--warning)_60%,var(--ink))]',
  good: 'bg-good/12 text-good-ink',
  muted: 'bg-surface-2 text-ink-3',
};

export function BandPill({ r }: { r: Reservoir }) {
  const band = bandOf(r);
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${TONE_CLASS[bandTone(band)]}`}>{bandLabel(r, band)}</span>;
}

function TrendLine({ r, f }: { r: Reservoir; f?: ReservoirForecast }) {
  const flow = flowOf(r, f);
  const rate = f?.trendPercentPerHour;
  if (isOffline(r))
    return (
      <span className="inline-flex items-center gap-1.5 text-critical">
        <WifiOff size={13} /> Sem comunicação
      </span>
    );
  if (flow === 'esvaziando')
    return (
      <span className="inline-flex items-center gap-1.5 text-serious">
        <TrendingDown size={14} /> Esvaziando{rate ? ` ${num(Math.abs(rate), 1)}%/h` : ''}
      </span>
    );
  if (flow === 'enchendo')
    return (
      <span className="inline-flex items-center gap-1.5 text-good-ink">
        <TrendingUp size={14} /> Enchendo{rate ? ` ${num(rate, 1)}%/h` : ''}
      </span>
    );
  return <span className="text-ink-2">{f?.status === 'sem_dados' && !r.providerData ? 'Sem dados recentes' : 'Estável'}</span>;
}

export function ReservoirsPage() {
  const { data, isLoading } = useReservoirs();
  const { data: fc } = useQuery({ queryKey: ['forecast'], queryFn: () => api.get<ReservoirForecast[]>('/admin/insights/reservoir-forecast'), refetchInterval: 60_000 });
  const { can } = useAuth();
  const condos = useCondos();
  const condoName = new Map((condos.data ?? []).map((c) => [c.id, c.name]));
  const [editing, setEditing] = useState<Partial<Reservoir> | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const fcBy = new Map((fc ?? []).map((f) => [f.reservoirId, f]));
  const all = data ?? [];
  const attention = (r: Reservoir) => ['critical', 'low', 'high', 'overflow'].includes(bandOf(r));
  const list = all.filter((r) =>
    filter === 'all' ? true : filter === 'attention' ? attention(r) : filter === 'offline' ? isOffline(r) : flowOf(r, fcBy.get(r.id)) === 'esvaziando',
  );
  const totalCap = all.reduce((s, r) => s + r.capacityLiters, 0);
  const totalVol = all.reduce((s, r) => s + (r.state?.volumeLiters ?? 0), 0);
  const counts = all.reduce<Record<Band, number>>((acc, r) => ({ ...acc, [bandOf(r)]: (acc[bandOf(r)] ?? 0) + 1 }), {} as Record<Band, number>);
  const today = all.reduce((s, r) => s + (r.providerData?.dailyConsumption ?? 0), 0);
  const hasToday = all.some((r) => r.providerData?.dailyConsumption !== undefined && r.providerData?.dailyConsumption !== null);
  const open = all.find((r) => r.id === openId);
  const [search, setSearch] = useSearchParams();
  const compareItem = search.get('item') ?? undefined;
  const setView = (v: 'painel' | 'comparar', item?: string) => setSearch(v === 'comparar' ? { ver: 'comparar', ...(item ? { item } : {}) } : {});

  if (search.get('ver') === 'comparar')
    return (
      <>
        <PageHeader
          title="Reservatórios"
          subtitle="Compare a saída de água entre dias ou períodos, no total ou por reservatório."
          actions={<ViewSwitch value="comparar" onChange={(v) => setView(v)} />}
        />
        <ConsumptionCompare key={compareItem ?? 'all'} kind="reservoir" initialId={compareItem} />
      </>
    );

  return (
    <>
      <PageHeader
        title="Reservatórios"
        subtitle={data ? `${liters(totalVol)} armazenados de ${liters(totalCap)} de capacidade (${pct(totalCap ? (totalVol / totalCap) * 100 : null)})` : undefined}
        actions={
          <>
            <ViewSwitch value="painel" onChange={(v) => setView(v)} />
            <Segmented
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'Todos' },
                { value: 'attention', label: 'Pedem atenção' },
                { value: 'falling', label: 'Esvaziando' },
                { value: 'offline', label: 'Sem comunicação' },
              ]}
            />
            {can('admin') && (
              <button className="btn btn-primary" onClick={() => setEditing({})}>
                <Plus size={15} /> Novo reservatório
              </button>
            )}
          </>
        }
      />
      {!!all.length && (
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
          <Summary label="Críticos ou transbordando" value={(counts.critical ?? 0) + (counts.overflow ?? 0)} tone="critical" />
          <Summary label="Nível baixo" value={counts.low ?? 0} tone="warning" />
          <Summary label="Nível alto" value={counts.high ?? 0} tone="warning" />
          <Summary label="Normais" value={counts.normal ?? 0} tone="good" />
          <Summary label="Consumo hoje (pelo nível)" value={hasToday ? `${num(today, 1)} m³` : '—'} />
        </div>
      )}
      {isLoading ? (
        <Spinner />
      ) : !list.length ? (
        <div className="card">
          <Empty icon={<Waves size={28} />} title={all.length ? 'Nenhum reservatório neste filtro' : 'Nenhum reservatório cadastrado'}>
            Cadastre caixas d'água, cisternas e tanques e associe o sensor de nível. Os reservatórios do supervisório da Metam aparecem aqui sozinhos.
          </Empty>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {list.map((r) => {
            const f = fcBy.get(r.id);
            const band = bandOf(r);
            const tone = bandTone(band);
            return (
              <div
                key={r.id}
                className={`card cursor-pointer p-5 transition-shadow hover:shadow-md ${tone === 'critical' ? 'border-critical/50' : ''}`}
                onClick={() => setOpenId(r.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === 'Enter' && setOpenId(r.id)}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{r.name}</div>
                    <div className="flex items-center gap-1.5 text-xs text-ink-3">
                      {(r.condominiumId && condoName.get(r.condominiumId)) ?? r.groupName ?? <span className="text-warning">Sem condomínio</span>}
                      {r.source === 'metam' && <Tag tone="accent">Metam</Tag>}
                    </div>
                  </div>
                  {can('admin') && (
                    <button
                      className="btn btn-ghost p-1.5"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditing(r);
                      }}
                      title="Ajustar"
                    >
                      <Pencil size={14} />
                    </button>
                  )}
                </div>
                <div className="mt-3 flex items-center gap-4">
                  <Tank {...tankPropsOf(r, f)} size="md" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <BandPill r={r} />
                    <div>
                      <div className={`tabular text-3xl font-semibold ${tone === 'critical' ? 'text-critical' : ''}`}>{pct(r.state?.levelPercent, 1)}</div>
                      <div className="text-xs text-ink-2">
                        {liters(r.state?.volumeLiters)} de {liters(r.capacityLiters)}
                      </div>
                    </div>
                    <div className="text-xs">
                      <TrendLine r={r} f={f} />
                    </div>
                    {r.providerData?.dailyConsumption !== undefined && r.providerData?.dailyConsumption !== null && (
                      <div className="flex items-center gap-1.5 text-xs text-ink-2">
                        <Droplets size={13} /> Hoje: <span className="tabular font-medium text-ink">{num(r.providerData.dailyConsumption, 1)} {r.providerData.consumptionUnit ?? 'm³'}</span>
                      </div>
                    )}
                    {f?.hoursToMinimum !== null && f?.hoursToMinimum !== undefined && (
                      <div className="rounded-lg bg-serious/10 px-2.5 py-1.5 text-xs text-serious">
                        Atinge o mínimo ({r.minLevelPercent}%) em {hours(f.hoursToMinimum)}
                      </div>
                    )}
                    <div className="text-[11px] text-ink-3">Medido {ago(r.state?.measuredAt)}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {open && (
        <ReservoirDetail r={open} f={fcBy.get(open.id)} onClose={() => setOpenId(null)} onEdit={can('admin') ? () => setEditing(open) : undefined} onCompare={() => setView('comparar', open.id)} />
      )}
      {editing && <ReservoirForm r={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

/** Alterna entre o painel ao vivo e a comparação de consumo. */
export function ViewSwitch({ value, onChange }: { value: 'painel' | 'comparar'; onChange: (v: 'painel' | 'comparar') => void }) {
  return (
    <Segmented
      value={value}
      onChange={onChange}
      options={[
        { value: 'painel', label: 'Painel' },
        { value: 'comparar', label: 'Comparar consumo' },
      ]}
    />
  );
}

function Summary({ label, value, tone }: { label: string; value: number | string; tone?: 'critical' | 'warning' | 'good' }) {
  const color = tone === 'critical' && value ? 'text-critical' : tone === 'warning' && value ? 'text-serious' : tone === 'good' ? 'text-good-ink' : '';
  return (
    <div className="card px-4 py-3">
      <div className="text-xs text-ink-2">{label}</div>
      <div className={`tabular mt-1 text-2xl font-semibold ${color}`}>{value}</div>
    </div>
  );
}

/** Nível em % ao longo do tempo: usa level_percent ou converte level_cm pela altura útil. */
function useLevelSeries(r: Reservoir, period: '24h' | '7d') {
  return useQuery({
    queryKey: ['reservoir-series', r.id, r.deviceId, period, r.heightCm, r.settings?.sensorOffsetCm],
    enabled: !!r.deviceId,
    refetchInterval: 60_000,
    queryFn: async (): Promise<TsPoint[]> => {
      const to = new Date();
      const ms = period === '24h' ? 24 * 3600_000 : 7 * 24 * 3600_000;
      const q = { bucket: period === '24h' ? '15 minutes' : '1 hour', from: new Date(to.getTime() - ms).toISOString(), to: to.toISOString() };
      const pctData = await api.get<SeriesPoint[]>(`/admin/devices/${r.deviceId}/readings`, { ...q, metric: 'level_percent' });
      if (pctData.length) return pctData.map((d) => ({ t: Date.parse(d.time), v: d.avg, min: d.min, max: d.max }));
      if (!r.heightCm) return [];
      const off = r.settings?.sensorOffsetCm ?? 0;
      const toPct = (cm: number) => Math.max(0, Math.min(100, ((cm + off) / r.heightCm!) * 100));
      const cm = await api.get<SeriesPoint[]>(`/admin/devices/${r.deviceId}/readings`, { ...q, metric: 'level_cm' });
      return cm.map((d) => ({ t: Date.parse(d.time), v: toPct(d.avg), min: toPct(d.min), max: toPct(d.max) }));
    },
  });
}

function ReservoirDetail({ r, f, onClose, onEdit, onCompare }: { r: Reservoir; f?: ReservoirForecast; onClose: () => void; onEdit?: () => void; onCompare?: () => void }) {
  const [period, setPeriod] = useState<'24h' | '7d'>('24h');
  const { data: series, isLoading } = useLevelSeries(r, period);
  const s = r.settings ?? {};
  const pd = r.providerData;
  const refs = [
    ...(s.criticalLevelPercent !== null && s.criticalLevelPercent !== undefined ? [{ y: s.criticalLevelPercent, label: 'Crítico', tone: 'critical' as const }] : []),
    { y: r.minLevelPercent, label: 'Mínimo', tone: 'warning' as const },
    { y: r.maxLevelPercent, label: 'Máximo', tone: 'warning' as const },
    ...(s.overflowLevelPercent !== null && s.overflowLevelPercent !== undefined ? [{ y: s.overflowLevelPercent, label: 'Transbordo', tone: 'critical' as const }] : []),
  ];
  const hourly = (pd?.hourlyConsumption ?? []).map((x) => ({ t: Date.parse(x.time), v: x.value, label: new Date(x.time).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) }));
  return (
    <Modal
      title={r.name}
      open
      onClose={onClose}
      wide
      footer={
        <>
          {r.deviceId && (
            <Link to={`/dispositivos/${r.deviceId}`} className="btn mr-auto">
              Ver sensor <ArrowRight size={14} />
            </Link>
          )}
          {onCompare && r.deviceId && (
            <button className="btn" onClick={onCompare}>
              <BarChart3 size={14} /> Comparar consumo
            </button>
          )}
          {onEdit && (
            <button className="btn" onClick={onEdit}>
              <Pencil size={14} /> Ajustar
            </button>
          )}
          <button className="btn btn-primary" onClick={onClose}>
            Fechar
          </button>
        </>
      }
    >
      <div className="flex flex-wrap items-start gap-6">
        <div className="mx-auto">
          <Tank {...tankPropsOf(r, f)} size="lg" marks />
        </div>
        <div className="min-w-[240px] flex-1 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <BandPill r={r} />
            {r.groupName && <span className="text-xs text-ink-3">{r.groupName}</span>}
            {r.source === 'metam' && <Tag tone="accent">Metam</Tag>}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Kpi label="Nível" value={pct(r.state?.levelPercent, 1)} sub={`medido ${ago(r.state?.measuredAt)}`} />
            <Kpi label="Volume" value={liters(r.state?.volumeLiters)} sub={`de ${liters(r.capacityLiters)}`} />
            <Kpi label="Tendência" value={<span className="text-sm"><TrendLine r={r} f={f} /></span>} sub={f?.trendLitersPerHour ? `${f.trendLitersPerHour > 0 ? '+' : ''}${num(f.trendLitersPerHour, 0)} L/h` : undefined} />
            <Kpi
              label="Autonomia"
              value={f?.hoursToMinimum !== null && f?.hoursToMinimum !== undefined ? `mínimo em ${hours(f.hoursToMinimum)}` : f?.hoursToEmpty ? `vazio em ${hours(f.hoursToEmpty)}` : '—'}
            />
            {pd?.dailyConsumption !== undefined && pd?.dailyConsumption !== null && <Kpi label="Consumo hoje (pelo nível)" value={`${num(pd.dailyConsumption, 1)} ${pd.consumptionUnit ?? 'm³'}`} />}
            {r.heightCm ? <Kpi label="Altura útil" value={`${num(r.heightCm / 100, 2)} m`} sub={s.sensorOffsetCm ? `sensor a ${num(s.sensorOffsetCm, 0)} cm do fundo` : undefined} /> : null}
          </div>
          {pd && (
            <div className="rounded-xl bg-surface-2 p-3 text-xs text-ink-2">
              <div className="mb-1 font-medium text-ink">Na Metam</div>
              <div>
                {pd.supervisoryName ? `Supervisório "${pd.supervisoryName}"` : 'Supervisório'}
                {pd.percentage !== null && pd.percentage !== undefined ? ` · nível informado ${pct(pd.percentage, 0)}` : ''}
                {pd.value !== null && pd.value !== undefined ? ` (${num(pd.value, 2)} ${pd.unit ?? ''})` : ''}
              </div>
              <div>
                Último envio {dateTime(pd.lastReport)} · {pd.communicating === false ? 'sem comunicação' : 'comunicando'}
                {pd.alertWithoutCommunication ? ` · avisa se ficar ${pd.delayedCommunicationAlertMinutes ?? '?'} min sem comunicar` : ''}
              </div>
              {s.syncFromProvider !== false ? <div>Capacidade, altura e faixas seguem o cadastro da Metam.</div> : <div>Capacidade, altura e faixas ajustadas aqui no SigmaPi.</div>}
            </div>
          )}
          {r.source === 'metam' && r.deviceId && onEdit && <MetamQuick deviceId={r.deviceId} />}
        </div>
      </div>
      <div className="mt-6">
        <div className="mb-2 flex items-center justify-between">
          <div className="text-sm font-medium">Nível</div>
          <Segmented
            value={period}
            onChange={setPeriod}
            options={[
              { value: '24h', label: '24 horas' },
              { value: '7d', label: '7 dias' },
            ]}
          />
        </div>
        {isLoading ? <Spinner /> : series?.length ? <TimeSeriesChart data={series} unit="%" height={240} refLines={refs} domain={[0, 100]} /> : <Empty title="Sem leituras no período" />}
      </div>
      {hourly.length > 0 && (
        <div className="mt-6">
          <div className="mb-2 text-sm font-medium">Consumo por hora hoje (calculado pela Metam pela descida do nível)</div>
          <BarsChart data={hourly} unit={pd?.consumptionUnit ?? 'm³'} height={200} digits={1} />
        </div>
      )}
    </Modal>
  );
}

/** Bomba (relés) e atalho para a configuração completa na Metam. */
function MetamQuick({ deviceId }: { deviceId: string }) {
  const { data, isLoading } = useMetamConfig(deviceId);
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <div className="text-sm font-medium">Bomba e relés</div>
        <Link to={`/dispositivos/${deviceId}`} className="text-xs text-accent hover:underline">
          Regras, sensor e contatos na Metam
        </Link>
      </div>
      {isLoading ? <div className="text-xs text-ink-3">Lendo a Metam...</div> : data ? <RelaySwitches deviceId={deviceId} config={data} compact /> : <div className="text-xs text-ink-3">Não foi possível ler a Metam agora.</div>}
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) {
  return (
    <div>
      <div className="text-xs text-ink-2">{label}</div>
      <div className="tabular mt-0.5 text-lg font-semibold">{value}</div>
      {sub && <div className="text-[11px] text-ink-3">{sub}</div>}
    </div>
  );
}

const SHAPES: { value: TankShape; label: string }[] = [
  { value: 'cilindro', label: 'Cilindro' },
  { value: 'caixa', label: "Caixa d'água" },
  { value: 'cisterna', label: 'Cisterna' },
];

export function ReservoirForm({ r, onClose, lockCondoId }: { r: Partial<Reservoir>; onClose: () => void; lockCondoId?: string }) {
  const { can } = useAuth();
  const condos = useCondos();
  const qc = useQueryClient();
  const toast = useToast();
  const s = r.settings ?? {};
  const str = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
  const [f, setF] = useState({
    name: r.name ?? '',
    deviceId: r.deviceId ?? '',
    groupName: r.groupName ?? '',
    condominiumId: r.condominiumId ?? lockCondoId ?? '',
    capacityLiters: str(r.capacityLiters),
    heightCm: str(r.heightCm),
    sensorOffsetCm: str(s.sensorOffsetCm),
    criticalLevelPercent: str(s.criticalLevelPercent),
    minLevelPercent: String(r.minLevelPercent ?? 20),
    maxLevelPercent: String(r.maxLevelPercent ?? 95),
    overflowLevelPercent: str(s.overflowLevelPercent),
    fireReservePercent: str(s.fireReservePercent),
    labelCritical: s.labels?.critical ?? '',
    labelLow: s.labels?.low ?? '',
    labelHigh: s.labels?.high ?? '',
    labelOverflow: s.labels?.overflow ?? '',
    shape: (s.shape ?? 'cilindro') as TankShape,
    syncFromProvider: s.syncFromProvider !== false,
    pushToMetam: true,
    active: r.active ?? true,
  });
  const set = <K extends keyof typeof f>(k: K) => (v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const n = (v: string) => (v.trim() ? Number(v.replace(',', '.')) : undefined);
  const nn = (v: string) => (v.trim() ? Number(v.replace(',', '.')) : null);
  const fromProvider = !!r.source;
  const locked = fromProvider && f.syncFromProvider;
  const body = () => ({
    name: f.name,
    deviceId: f.deviceId || undefined,
    groupName: f.groupName || undefined,
    condominiumId: f.condominiumId || null,
    ...(locked
      ? {}
      : {
          capacityLiters: n(f.capacityLiters),
          heightCm: n(f.heightCm),
          minLevelPercent: n(f.minLevelPercent),
          maxLevelPercent: n(f.maxLevelPercent),
        }),
    active: f.active,
    settings: {
      sensorOffsetCm: nn(f.sensorOffsetCm),
      shape: f.shape,
      ...(fromProvider ? { syncFromProvider: f.syncFromProvider } : {}),
      ...(locked
        ? {}
        : {
            criticalLevelPercent: nn(f.criticalLevelPercent),
            overflowLevelPercent: nn(f.overflowLevelPercent),
            fireReservePercent: nn(f.fireReservePercent),
            labels: { critical: f.labelCritical || null, low: f.labelLow || null, high: f.labelHigh || null, overflow: f.labelOverflow || null },
          }),
    },
  });
  const done = (msg: string) => {
    void qc.invalidateQueries({ queryKey: ['reservoirs'] });
    void qc.invalidateQueries({ queryKey: ['condo-reservoirs'] });
    void qc.invalidateQueries({ queryKey: ['condos'] });
    toast(msg);
    onClose();
  };
  const save = useMutation({
    mutationFn: async () => {
      await (r.id ? api.patch<Reservoir>(`/admin/reservoirs/${r.id}`, body()) : api.post<Reservoir>('/admin/reservoirs', body()));
      if (r.source !== 'metam' || locked || !f.pushToMetam || !r.id) return null;
      return api.post<{ changes: string[] }>(`/admin/metam/reservoirs/${r.id}/push`);
    },
    onSuccess: (pushed) =>
      done(
        pushed
          ? pushed.changes.length
            ? `Reservatório salvo aqui e na Metam: ${pushed.changes.join('; ')}`
            : 'Reservatório salvo; na Metam já estava igual'
          : r.id
            ? 'Reservatório atualizado'
            : 'Reservatório cadastrado',
      ),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const del = useMutation({ mutationFn: () => api.del(`/admin/reservoirs/${r.id}`), onSuccess: () => done('Reservatório excluído') });
  const preview = Number(r.state?.levelPercent ?? 65);
  return (
    <Modal
      title={r.id ? 'Ajustar reservatório' : 'Novo reservatório'}
      open
      onClose={onClose}
      wide
      footer={
        <>
          {r.id && (
            <button className="btn btn-danger mr-auto" onClick={() => confirm('Excluir este reservatório?') && del.mutate()}>
              <Trash2 size={14} /> Excluir
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!f.name || (!locked && !f.capacityLiters) || save.isPending} onClick={() => save.mutate()}>
            Salvar
          </button>
        </>
      }
    >
      <div className="flex flex-wrap gap-6">
        <div className="min-w-[280px] flex-1">
          <Field label="Nome">
            <input className="input" value={f.name} onChange={(e) => set('name')(e.target.value)} placeholder="Caixa superior - Torre 1" />
          </Field>
          <Field label="Condomínio" hint="Os alertas deste reservatório vão para os responsáveis do condomínio e ele aparece no resumo diário e na tela do condomínio.">
            <select className="input" value={f.condominiumId} disabled={!!lockCondoId} onChange={(e) => set('condominiumId')(e.target.value)}>
              <option value="">Nenhum (reservatório avulso)</option>
              {(condos.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            <Field label="Grupo (opcional, para relatórios)">
              <input className="input" value={f.groupName} onChange={(e) => set('groupName')(e.target.value)} />
            </Field>
            <Field label="Ativo">
              <div className="pt-1.5">
                <Toggle checked={f.active} onChange={set('active')} />
              </div>
            </Field>
          </div>
          <Field label="Sensor de nível (dispositivo)">
            <DevicePicker value={f.deviceId} onChange={set('deviceId')} prefer="reservoir" />
          </Field>

          {fromProvider && (
            <div className="mb-4 flex items-start justify-between gap-4 rounded-xl bg-accent-soft p-3 text-sm">
              <div>
                <div className="font-medium">Seguir o cadastro da Metam</div>
                <div className="text-xs text-ink-2">
                  Ligado: capacidade, altura e faixas vêm da Metam a cada coleta. Desligue para ajustar esses valores aqui.
                </div>
              </div>
              <Toggle checked={f.syncFromProvider} onChange={set('syncFromProvider')} />
            </div>
          )}
          {r.source === 'metam' && !locked && can('admin') && (
            <div className="mb-4 flex items-start justify-between gap-4 rounded-xl border border-line p-3 text-sm">
              <div>
                <div className="font-medium">Gravar também na Metam</div>
                <div className="text-xs text-ink-2">
                  Leva capacidade e altura para o sensor e as faixas para as regras de alerta do reservatório na Metam. As cores do supervisório da Metam não mudam (este usuário só pode ler o supervisório).
                </div>
              </div>
              <Toggle checked={f.pushToMetam} onChange={set('pushToMetam')} />
            </div>
          )}

          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-3">Tamanho</div>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
            <Field label="Capacidade (L)">
              <input className={`input ${locked ? "opacity-55" : ""}`} disabled={locked} value={f.capacityLiters} onChange={(e) => set('capacityLiters')(e.target.value)} />
            </Field>
            <Field label="Altura útil (cm)" hint="Converte nível em cm para %.">
              <input className={`input ${locked ? "opacity-55" : ""}`} disabled={locked} value={f.heightCm} onChange={(e) => set('heightCm')(e.target.value)} />
            </Field>
            <Field label="Sensor ao fundo (cm)" hint="Somado ao nível medido.">
              <input className="input" value={f.sensorOffsetCm} onChange={(e) => set('sensorOffsetCm')(e.target.value)} placeholder="0" />
            </Field>
          </div>

          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-3">Faixas de nível (%) e como cada uma aparece</div>
          <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-4">
            <Field label="Crítico (abaixo)">
              <input className={`input ${locked ? "opacity-55" : ""}`} disabled={locked} value={f.criticalLevelPercent} onChange={(e) => set('criticalLevelPercent')(e.target.value)} placeholder="—" />
            </Field>
            <Field label="Mínimo">
              <input className={`input ${locked ? "opacity-55" : ""}`} disabled={locked} value={f.minLevelPercent} onChange={(e) => set('minLevelPercent')(e.target.value)} />
            </Field>
            <Field label="Máximo">
              <input className={`input ${locked ? "opacity-55" : ""}`} disabled={locked} value={f.maxLevelPercent} onChange={(e) => set('maxLevelPercent')(e.target.value)} />
            </Field>
            <Field label="Transbordo">
              <input className={`input ${locked ? "opacity-55" : ""}`} disabled={locked} value={f.overflowLevelPercent} onChange={(e) => set('overflowLevelPercent')(e.target.value)} placeholder="—" />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-x-4">
            <Field label="Nome do crítico">
              <input className={`input ${locked ? "opacity-55" : ""}`} disabled={locked} value={f.labelCritical} onChange={(e) => set('labelCritical')(e.target.value)} placeholder="Nível crítico" />
            </Field>
            <Field label="Nome do baixo">
              <input className={`input ${locked ? "opacity-55" : ""}`} disabled={locked} value={f.labelLow} onChange={(e) => set('labelLow')(e.target.value)} placeholder="Nível baixo" />
            </Field>
            <Field label="Nome do alto">
              <input className={`input ${locked ? "opacity-55" : ""}`} disabled={locked} value={f.labelHigh} onChange={(e) => set('labelHigh')(e.target.value)} placeholder="Nível alto" />
            </Field>
            <Field label="Nome do transbordo">
              <input className={`input ${locked ? "opacity-55" : ""}`} disabled={locked} value={f.labelOverflow} onChange={(e) => set('labelOverflow')(e.target.value)} placeholder="Risco de transbordo" />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-x-4">
            <Field label="Reserva de incêndio (%)" hint="Parte do fundo que não pode ser usada.">
              <input className={`input ${locked ? "opacity-55" : ""}`} disabled={locked} value={f.fireReservePercent} onChange={(e) => set('fireReservePercent')(e.target.value)} placeholder="—" />
            </Field>
          </div>
          <Field label="Desenho">
            <Segmented value={f.shape} onChange={set('shape')} options={SHAPES} />
          </Field>
        </div>
        <div className="mx-auto flex flex-col items-center gap-2">
          <div className="text-xs text-ink-3">Prévia</div>
          <Tank
            level={preview}
            min={n(f.minLevelPercent) ?? 20}
            max={n(f.maxLevelPercent) ?? 95}
            critical={nn(f.criticalLevelPercent)}
            overflow={nn(f.overflowLevelPercent)}
            fireReserve={nn(f.fireReservePercent)}
            shape={f.shape}
            size="md"
            marks
          />
        </div>
      </div>
    </Modal>
  );
}

import { useQuery } from '@tanstack/react-query';
import { Activity, ArrowDownRight, ArrowUpRight, Cpu, Droplets, Siren } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router';
import { BarsChart } from '../components/charts';
import { FleetMap, MapLegend, toneFor } from '../components/FleetMap';
import { Tank } from '../components/Tank';
import { Card, Empty, PageHeader, SeverityBadge, Spinner, StatTile } from '../components/ui';
import { api } from '../lib/api';
import { ago, compact, hours, metricName, metricUnit, num, pct, time } from '../lib/format';
import { useAlerts, useDeviceIndex, useDevices, useOverview, useReservoirs, useWorstAlerts } from '../lib/queries';
import { useRealtime } from '../lib/realtime';
import type { ConsumptionReport, ReservoirForecast } from '../lib/types';

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

export function DashboardPage() {
  const { data: ov } = useOverview();
  const { data: devices } = useDevices();
  const { data: reservoirs } = useReservoirs();
  const { data: open } = useAlerts('open');
  const { data: forecast } = useQuery({
    queryKey: ['forecast'],
    queryFn: () => api.get<ReservoirForecast[]>('/admin/insights/reservoir-forecast'),
    refetchInterval: 60_000,
  });
  const { data: today } = useQuery({
    queryKey: ['consumption-today'],
    queryFn: () => api.get<ConsumptionReport>('/admin/reports/consumption', { from: startOfToday(), bucket: '1 hour' }),
    refetchInterval: 120_000,
  });
  const worst = useWorstAlerts();
  const deviceIdx = useDeviceIndex();

  const total = devices?.length ?? 0;
  const online = devices?.filter((d) => d.status === 'online').length ?? 0;
  const offline = devices?.filter((d) => d.status === 'offline').length ?? 0;
  const critical = ov?.openAlerts.find((a) => a.severity === 'critical')?.total ?? 0;
  const openTotal = ov?.openAlerts.reduce((s, a) => s + a.total, 0) ?? 0;
  const variation = ov?.consumption.variationPercent ?? null;

  const hourly = useMemo(() => {
    const m = new Map<number, number>();
    for (const r of today?.rows ?? []) {
      if (r.unidade !== 'm3') continue;
      const t = Date.parse(String(r.periodo));
      m.set(t, (m.get(t) ?? 0) + Number(r.consumo));
    }
    return [...m].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, v }));
  }, [today]);

  const fcById = new Map((forecast ?? []).map((f) => [f.reservoirId, f]));
  const markers = (devices ?? []).map((d) => ({ device: d, tone: toneFor(d, worst.get(d.id)) }));

  return (
    <>
      <PageHeader
        title="Visão geral"
        subtitle={ov ? `Atualizado ${time(ov.generatedAt, true)} · ${total} dispositivos em ${plural(new Set(devices?.map((d) => d.connectionId)).size, 'integração', 'integrações')}` : 'Carregando…'}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Dispositivos online"
          value={`${online}`}
          unit={`de ${total}`}
          icon={<Cpu size={18} />}
          tone={offline ? 'warning' : 'good'}
          hint={
            <div className="flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3">
                <div className="h-full rounded-full bg-good" style={{ width: `${total ? (online / total) * 100 : 0}%` }} />
              </div>
              <span>{offline ? `${offline} offline` : 'todos comunicando'}</span>
            </div>
          }
        />
        <StatTile
          label="Alertas abertos"
          value={openTotal}
          icon={<Siren size={18} />}
          tone={critical ? 'critical' : openTotal ? 'warning' : 'good'}
          hint={critical ? <span className="text-critical">{critical} crítico{critical > 1 ? 's' : ''} aguardando ação</span> : 'Nenhum alerta crítico'}
        />
        <StatTile
          label="Consumo de água hoje"
          value={num(ov?.consumption.todayUntilNow, 1)}
          unit="m³"
          icon={<Droplets size={18} />}
          hint={
            variation === null ? (
              'Sem base de comparação'
            ) : (
              <span className="inline-flex items-center gap-1">
                {variation >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
                {pct(Math.abs(variation), 1)} {variation >= 0 ? 'acima' : 'abaixo'} de ontem no mesmo horário
              </span>
            )
          }
        />
        <StatTile
          label="Leituras na última hora"
          value={compact(ov?.ingestion.last_hour)}
          icon={<Activity size={18} />}
          hint={`${ov?.ingestion.devices_reporting ?? 0} dispositivos enviando dados`}
        />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card
          className="xl:col-span-2"
          title="Reservatórios"
          actions={
            <Link to="/reservatorios" className="text-xs text-accent hover:underline">
              Ver todos
            </Link>
          }
        >
          {!reservoirs ? (
            <Spinner />
          ) : !reservoirs.length ? (
            <Empty title="Nenhum reservatório cadastrado">Cadastre em Reservatórios para acompanhar nível, volume e autonomia.</Empty>
          ) : (
            <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
              {reservoirs.slice(0, 8).map((r) => {
                const f = fcById.get(r.id);
                return (
                  <Link key={r.id} to={r.deviceId ? `/dispositivos/${r.deviceId}` : '/reservatorios'} className="group flex items-center gap-3 rounded-xl p-1.5 hover:bg-surface-2">
                    <Tank level={r.state?.levelPercent ?? null} min={r.minLevelPercent} max={r.maxLevelPercent} size="sm" />
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium" title={r.name}>
                        {r.name}
                      </div>
                      <div className={`tabular text-lg font-semibold ${r.state?.status === 'low' ? 'text-critical' : ''}`}>{pct(r.state?.levelPercent, 0)}</div>
                      <div className="text-[11px] text-ink-3">
                        {f?.status === 'esvaziando' && f.hoursToMinimum !== null ? `mínimo em ${hours(f.hoursToMinimum)}` : f?.status === 'enchendo' ? 'enchendo' : f?.status === 'esvaziando' ? 'esvaziando' : 'estável'}
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </Card>
        <LiveFeed />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card
          className="xl:col-span-2"
          title="Mapa da operação"
          bodyClass="p-3"
          actions={<MapLegend />}
        >
          <FleetMap markers={markers} height={380} />
        </Card>
        <Card
          title="Alertas ativos"
          bodyClass="p-0"
          actions={
            <Link to="/alertas" className="text-xs text-accent hover:underline">
              Central de alertas
            </Link>
          }
        >
          {!open ? (
            <Spinner />
          ) : !open.items.length ? (
            <Empty title="Tudo em ordem">Nenhum alerta aberto agora.</Empty>
          ) : (
            <ul className="scroll-thin max-h-[404px] divide-y divide-line overflow-y-auto">
              {open.items.slice(0, 12).map((a) => (
                <li key={a.id} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <SeverityBadge severity={a.severity} />
                    <span className="text-[11px] text-ink-3">{ago(a.triggeredAt)}</span>
                  </div>
                  <div className="mt-1.5 text-sm">{a.message}</div>
                  <div className="mt-0.5 text-xs text-ink-3">{a.deviceId ? deviceIdx.get(a.deviceId)?.location?.site ?? deviceIdx.get(a.deviceId)?.name : 'Condomínio inteiro'}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card className="mt-4" title="Consumo de água hoje, por hora (todos os medidores)">
        {!today ? <Spinner /> : hourly.length ? <BarsChart data={hourly} unit="m³" digits={2} height={220} /> : <Empty title="Sem leituras de volume hoje" />}
      </Card>
    </>
  );
}

function LiveFeed() {
  const { feed, state } = useRealtime();
  const idx = useDeviceIndex();
  const navigate = useNavigate();
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <span className={state === 'live' ? 'text-good' : 'text-warning'}>
            <span className="live-dot block" />
          </span>
          Leituras ao vivo
        </span>
      }
      bodyClass="p-0"
    >
      {!feed.length ? (
        <Empty title={state === 'live' ? 'Aguardando a próxima leitura…' : 'Conectando ao tempo real…'}>As leituras aparecem aqui assim que chegam dos provedores.</Empty>
      ) : (
        <ul className="scroll-thin h-[330px] divide-y divide-line overflow-y-auto">
          {feed.map((r, i) => (
            <li key={`${r.deviceId}-${r.metric}-${r.time}-${i}`} className="flash flex cursor-pointer items-center gap-3 px-5 py-2.5 hover:bg-surface-2" onClick={() => navigate(`/dispositivos/${r.deviceId}`)}>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px]">{idx.get(r.deviceId)?.name ?? r.deviceId.slice(0, 8)}</div>
                <div className="text-[11px] text-ink-3">
                  {metricName(r.metric)} · {time(r.time, true)}
                </div>
              </div>
              <div className="tabular text-sm font-semibold">
                {num(r.value, 2)} <span className="text-xs font-normal text-ink-2">{metricUnit[r.metric] ?? r.unit ?? ''}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

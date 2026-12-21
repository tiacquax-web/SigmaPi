import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Activity, CircleAlert, CirclePause, CirclePlay, CloudDownload, Radio, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Empty, ErrorBox, PageHeader, Segmented, Spinner, StatTile, StatusPill, Tag, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, dateTime, metricName, metricUnit, num, time } from '../lib/format';
import { useReadingStream, useRealtime } from '../lib/realtime';
import type { LiveDeviceLatest, LiveFeedItem, LiveRefreshResult, LiveSource, LiveSourceMode, LiveSourceState } from '../lib/types';

const stateLabel: Record<LiveSourceState, string> = {
  receiving: 'Recebendo',
  stale: 'Sem leituras recentes',
  error: 'Com erro',
  disabled: 'Desligada',
  waiting: 'Aguardando a primeira leitura',
};
const stateTone: Record<LiveSourceState, string> = {
  receiving: 'text-good',
  stale: 'text-warning',
  error: 'text-critical',
  disabled: 'text-ink-3',
  waiting: 'text-ink-3',
};
const modeLabel: Record<LiveSourceMode, string> = { pull: 'API (coleta)', batch: 'Batch (arquivos)', mqtt: 'MQTT', webhook: 'Webhook' };

/** Ordem das métricas mostradas primeiro na lista de medidores. */
const MAIN_METRICS = ['volume', 'flow', 'energy', 'power', 'level_percent', 'level_cm', 'battery', 'signal'];

type Tab = 'feed' | 'latest';

export function LivePage() {
  const [tab, setTab] = useState<Tab>('feed');
  const [paused, setPaused] = useState(false);
  const [conn, setConn] = useState('');
  const { can } = useAuth();
  const rt = useRealtime();
  const qc = useQueryClient();
  const toast = useToast();

  const sources = useQuery({
    queryKey: ['live', 'sources'],
    queryFn: () => api.get<LiveSource[]>('/admin/live/sources'),
    refetchInterval: paused ? false : 20_000,
  });

  // Leitura nova pelo tempo real: atualiza a tela logo (agrupando rajadas).
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useReadingStream(() => {
    if (paused || timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      void qc.invalidateQueries({ queryKey: ['live'] });
    }, 1500);
  });
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const refresh = useMutation({
    mutationFn: (connectionId?: string) => api.post<LiveRefreshResult[]>(`/admin/live/refresh${connectionId ? `?connectionId=${connectionId}` : ''}`),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['live'] });
      void qc.invalidateQueries({ queryKey: ['devices'] });
      if (!res.length) return toast('Nenhuma integração ligada para buscar agora.', 'info');
      const total = res.reduce((s, r) => s + r.readings, 0);
      const failed = res.filter((r) => !r.ok);
      toast(
        `${total} leitura(s) nova(s).` + (failed.length ? ` Atenção: ${failed.map((f) => `${f.name} (${modeLabel[f.mode]}): ${f.message}`).join(' · ')}` : ''),
        failed.length ? 'error' : 'good',
      );
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  const list = sources.data ?? [];
  const totals = useMemo(
    () => ({
      h1: list.reduce((s, x) => s + x.received1h, 0),
      h24: list.reduce((s, x) => s + x.received24h, 0),
      last: list.reduce<string | null>((acc, x) => (x.lastReceivedAt && (!acc || x.lastReceivedAt > acc) ? x.lastReceivedAt : acc), null),
      receiving: list.filter((x) => x.state === 'receiving').length,
    }),
    [list],
  );

  return (
    <>
      <PageHeader
        title="Ao vivo"
        subtitle="O que está chegando agora de cada integração, a última leitura de cada medidor e a situação das fontes."
        actions={
          <>
            <span className={clsx('inline-flex items-center gap-1.5 text-xs font-medium', rt.state === 'live' ? 'text-good' : rt.state === 'offline' ? 'text-critical' : 'text-ink-3')}>
              <span className={clsx('h-1.5 w-1.5 rounded-full bg-current', rt.state === 'live' && 'live-dot')} />
              {rt.state === 'live' ? 'Tempo real ligado' : rt.state === 'offline' ? 'Tempo real desconectado (atualizando a cada 20 s)' : 'Conectando…'}
            </span>
            <button className="btn btn-ghost" onClick={() => setPaused((p) => !p)} title="Parar ou retomar a atualização automática">
              {paused ? <CirclePlay size={16} /> : <CirclePause size={16} />}
              {paused ? 'Retomar' : 'Pausar'}
            </button>
            {can('operator') && (
              <button className="btn btn-primary" disabled={refresh.isPending} onClick={() => refresh.mutate(undefined)}>
                <CloudDownload size={16} className={clsx(refresh.isPending && 'animate-pulse')} />
                {refresh.isPending ? 'Buscando…' : 'Puxar leituras agora'}
              </button>
            )}
          </>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label="Última leitura recebida" value={ago(totals.last)} hint={totals.last ? dateTime(totals.last) : 'Nenhuma leitura ainda'} icon={<Activity size={18} />} />
        <StatTile label="Recebidas na última hora" value={num(totals.h1, 0)} icon={<Radio size={18} />} tone={totals.h1 ? 'good' : undefined} />
        <StatTile label="Recebidas em 24 h" value={num(totals.h24, 0)} />
        <StatTile
          label="Integrações recebendo"
          value={`${totals.receiving}/${list.length}`}
          tone={list.length && totals.receiving < list.filter((x) => x.enabled).length ? 'warning' : 'good'}
          hint="Recebendo = leitura nova nas últimas 2 h"
        />
      </div>

      {sources.error ? (
        <ErrorBox error={sources.error} />
      ) : sources.isLoading ? (
        <Spinner />
      ) : !list.length ? (
        <div className="card mb-6">
          <Empty icon={<Radio size={28} />} title="Nenhuma integração cadastrada">
            Cadastre a GroupLink, a TIM ou a Metam em Integrações para as leituras começarem a chegar.
          </Empty>
        </div>
      ) : (
        <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map((s) => (
            <SourceCard key={s.id} s={s} canRefresh={can('operator')} busy={refresh.isPending && refresh.variables === s.id} onRefresh={() => refresh.mutate(s.id)} />
          ))}
        </div>
      )}

      <div className="card">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'feed', label: 'Chegando agora' },
              { value: 'latest', label: 'Última de cada medidor' },
            ]}
          />
          <select className="input h-9 max-w-[260px]" value={conn} onChange={(e) => setConn(e.target.value)}>
            <option value="">Todas as integrações</option>
            {list.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {paused && <Tag tone="warning">Atualização pausada</Tag>}
        </div>
        {tab === 'feed' ? <Feed connectionId={conn} paused={paused} /> : <LatestList connectionId={conn} paused={paused} />}
      </div>
    </>
  );
}

function SourceCard({ s, canRefresh, busy, onRefresh }: { s: LiveSource; canRefresh: boolean; busy: boolean; onRefresh: () => void }) {
  const fetchable = s.modes.includes('pull') || s.modes.includes('batch');
  return (
    <section className="card p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate font-semibold">{s.name}</div>
          <div className="mt-0.5 text-xs text-ink-3">{s.providerName}</div>
        </div>
        <span className={clsx('inline-flex shrink-0 items-center gap-1.5 text-xs font-medium', stateTone[s.state])}>
          <span className={clsx('h-1.5 w-1.5 rounded-full bg-current', s.state === 'receiving' && 'live-dot')} />
          {stateLabel[s.state]}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {s.modes.map((m) => (
          <Tag key={m} tone="accent">
            {modeLabel[m]}
          </Tag>
        ))}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
        <div>
          <dt className="text-xs text-ink-3">Última leitura recebida</dt>
          <dd className="font-medium" title={dateTime(s.lastReceivedAt)}>
            {ago(s.lastReceivedAt)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-3">Medição mais recente</dt>
          <dd className="font-medium">{s.lastReadingTime ? dateTime(s.lastReadingTime) : '—'}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-3">Recebidas (1 h / 24 h)</dt>
          <dd className="tabular font-medium">
            {num(s.received1h, 0)} / {num(s.received24h, 0)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-ink-3">Dispositivos</dt>
          <dd className="tabular font-medium">
            {s.devices} <span className="text-xs font-normal text-ink-3">({s.devicesOnline} online · {s.devicesOffline} offline)</span>
          </dd>
        </div>
        {s.mqtt && (
          <div className="col-span-2">
            <dt className="text-xs text-ink-3">MQTT</dt>
            <dd className={clsx('font-medium', s.mqtt.connected ? 'text-good' : 'text-critical')}>
              {s.mqtt.connected ? 'Conectado ao broker' : 'Desconectado do broker'}
              <span className="font-normal text-ink-2">
                {' '}
                · {num(s.mqtt.messages, 0)} mensagem(ns) desde que o servidor ligou · última {ago(s.mqtt.lastMessageAt)}
              </span>
            </dd>
          </div>
        )}
        {s.modes.includes('batch') && (
          <div className="col-span-2">
            <dt className="text-xs text-ink-3">Último arquivo Batch</dt>
            <dd className="font-medium">{s.lastFileAt ? `${ago(s.lastFileAt)} (${dateTime(s.lastFileAt)})` : 'Nenhum arquivo processado'}</dd>
          </div>
        )}
        {s.modes.includes('pull') && (
          <div className="col-span-2">
            <dt className="text-xs text-ink-3">Última coleta pela API</dt>
            <dd className="font-medium">
              {s.lastSyncAt ? `${ago(s.lastSyncAt)} (${dateTime(s.lastSyncAt)})` : 'Ainda não coletou'}
              {s.health?.collect && (
                <span className="font-normal text-ink-2">
                  {' '}
                  · {num(s.health.collect.rows, 0)} medição(ões) na resposta, {num(s.health.collect.readings, 0)} leitura(s) aproveitada(s)
                </span>
              )}
            </dd>
          </div>
        )}
      </dl>
      {!!(s.lastError || s.lastFileError || s.mqtt?.refusedTopics.length) && (
        <div className="mt-3 flex gap-2 rounded-lg bg-critical/10 px-3 py-2 text-xs text-critical">
          <CircleAlert size={14} className="mt-0.5 shrink-0" />
          <span className="break-words">
            {s.lastError ?? s.lastFileError ?? `Tópico recusado pelo broker: ${s.mqtt!.refusedTopics.join(', ')}`}
          </span>
        </div>
      )}
      {!s.lastError && !!s.health?.collect?.note && (
        <div className="mt-3 flex gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">
          <CircleAlert size={14} className="mt-0.5 shrink-0" />
          <span className="break-words">{s.health.collect.note}</span>
        </div>
      )}
      {canRefresh && fetchable && s.enabled && (
        <button className="btn btn-ghost mt-4 w-full justify-center" disabled={busy} onClick={onRefresh}>
          <RefreshCw size={15} className={clsx(busy && 'animate-spin')} />
          {busy ? 'Buscando…' : 'Puxar desta integração'}
        </button>
      )}
      {s.modes.length === 1 && s.modes[0] === 'mqtt' && (
        <p className="mt-4 text-xs text-ink-3">Pelo MQTT as leituras chegam sozinhas assim que o provedor envia; não há o que puxar.</p>
      )}
    </section>
  );
}

function context(x: { meterName: string | null; unitLabel: string | null; condominiumName: string | null; externalId: string }) {
  const parts = [x.condominiumName, x.unitLabel].filter(Boolean);
  return parts.length ? `${parts.join(' · ')} · ${x.externalId}` : x.externalId;
}

function Feed({ connectionId, paused }: { connectionId: string; paused: boolean }) {
  const navigate = useNavigate();
  const [hours, setHours] = useState('24');
  const q = useQuery({
    queryKey: ['live', 'feed', connectionId, hours],
    queryFn: () => api.get<LiveFeedItem[]>('/admin/live/feed', { limit: 300, connectionId: connectionId || undefined, hours }),
    refetchInterval: paused ? false : 10_000,
  });
  // Destaca as linhas que chegaram desde a última atualização.
  const seen = useRef<Set<string> | null>(null);
  const keyOf = (r: LiveFeedItem) => `${r.deviceId}|${r.metric}|${r.time}`;
  const fresh = useMemo(() => {
    const rows = q.data ?? [];
    const prev = seen.current;
    seen.current = new Set(rows.map(keyOf));
    return prev ? new Set(rows.map(keyOf).filter((k) => !prev.has(k))) : new Set<string>();
  }, [q.data]);

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5 text-xs text-ink-2">
        <span>Leituras na ordem em que chegaram ao sistema (as mais novas em cima).</span>
        <select className="input ml-auto h-8 w-auto" value={hours} onChange={(e) => setHours(e.target.value)}>
          <option value="1">Última hora</option>
          <option value="6">Últimas 6 h</option>
          <option value="24">Últimas 24 h</option>
          <option value="168">Últimos 7 dias</option>
        </select>
      </div>
      {q.error ? (
        <div className="p-4">
          <ErrorBox error={q.error} />
        </div>
      ) : q.isLoading ? (
        <Spinner />
      ) : !q.data?.length ? (
        <Empty icon={<Radio size={28} />} title="Nenhuma leitura chegou nesse período">
          Assim que uma integração enviar dados, eles aparecem aqui na hora. Se esperava leituras, veja nos quadros acima se a integração está com erro.
        </Empty>
      ) : (
        <div className="max-h-[640px] overflow-auto">
          <table className="table">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr>
                <th>Recebida</th>
                <th>Medidor / dispositivo</th>
                <th>Medição</th>
                <th>Horário da medição</th>
                <th>Integração</th>
              </tr>
            </thead>
            <tbody>
              {q.data.map((r) => (
                <tr key={keyOf(r)} className={clsx('clickable', fresh.has(keyOf(r)) && 'bg-accent-soft')} onClick={() => navigate(`/dispositivos/${r.deviceId}`)}>
                  <td className="tabular whitespace-nowrap">
                    {time(r.receivedAt, true)}
                    <div className="text-[11px] text-ink-3">{ago(r.receivedAt)}</div>
                  </td>
                  <td>
                    <div className="font-medium">{r.meterName ?? r.deviceName}</div>
                    <div className="text-xs text-ink-3">{context(r)}</div>
                  </td>
                  <td className="tabular whitespace-nowrap">
                    {num(r.value, 3)} <span className="text-xs text-ink-2">{metricUnit[r.metric] ?? r.unit ?? ''}</span>
                    <div className="text-[11px] text-ink-3">{metricName(r.metric)}</div>
                  </td>
                  <td className="tabular whitespace-nowrap text-ink-2">{dateTime(r.time)}</td>
                  <td className="text-ink-2">{r.connectionName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function LatestList({ connectionId, paused }: { connectionId: string; paused: boolean }) {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'recent' | 'late' | 'never'>('all');
  const q = useQuery({
    queryKey: ['live', 'latest', connectionId],
    queryFn: () => api.get<LiveDeviceLatest[]>('/admin/live/latest', { connectionId: connectionId || undefined }),
    refetchInterval: paused ? false : 30_000,
  });
  const DAY = 24 * 3600_000;
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (q.data ?? []).filter((d) => {
      const age = d.lastReceivedAt ? Date.now() - new Date(d.lastReceivedAt).getTime() : null;
      if (filter === 'recent' && (age === null || age > DAY)) return false;
      if (filter === 'late' && (age === null || age <= DAY)) return false;
      if (filter === 'never' && age !== null) return false;
      if (!s) return true;
      return `${d.deviceName} ${d.meterName ?? ''} ${d.externalId} ${d.unitLabel ?? ''} ${d.condominiumName ?? ''}`.toLowerCase().includes(s);
    });
  }, [q.data, search, filter, DAY]);

  const counts = useMemo(() => {
    const all = q.data ?? [];
    const recent = all.filter((d) => d.lastReceivedAt && Date.now() - new Date(d.lastReceivedAt).getTime() <= DAY).length;
    const never = all.filter((d) => !d.lastReceivedAt).length;
    return { all: all.length, recent, late: all.length - recent - never, never };
  }, [q.data, DAY]);

  const sorted = (m: LiveDeviceLatest['metrics']) =>
    [...m].sort((a, b) => {
      const ia = MAIN_METRICS.indexOf(a.metric);
      const ib = MAIN_METRICS.indexOf(b.metric);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
        <input className="input h-8 max-w-xs" placeholder="Buscar medidor, unidade, condomínio ou ID" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="ml-auto">
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `Todos (${counts.all})` },
              { value: 'recent', label: `Recebeu em 24 h (${counts.recent})` },
              { value: 'late', label: `Atrasados (${counts.late})` },
              { value: 'never', label: `Nunca recebeu (${counts.never})` },
            ]}
          />
        </div>
      </div>
      {q.error ? (
        <div className="p-4">
          <ErrorBox error={q.error} />
        </div>
      ) : q.isLoading ? (
        <Spinner />
      ) : !rows.length ? (
        <Empty title="Nenhum medidor encontrado" />
      ) : (
        <div className="max-h-[640px] overflow-auto">
          <table className="table">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr>
                <th>Medidor / dispositivo</th>
                <th>Últimos valores</th>
                <th>Horário da medição</th>
                <th>Recebida</th>
                <th>Situação</th>
                <th>Integração</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.deviceId} className="clickable" onClick={() => navigate(`/dispositivos/${d.deviceId}`)}>
                  <td>
                    <div className="font-medium">{d.meterName ?? d.deviceName}</div>
                    <div className="text-xs text-ink-3">{context(d)}</div>
                  </td>
                  <td className="tabular">
                    {d.metrics.length ? (
                      <div className="flex flex-col gap-0.5">
                        {sorted(d.metrics)
                          .slice(0, 3)
                          .map((m) => (
                            <div key={m.metric} className="whitespace-nowrap">
                              <span className="text-[11px] text-ink-3">{metricName(m.metric)}:</span> {num(m.value, 3)}{' '}
                              <span className="text-xs text-ink-2">{metricUnit[m.metric] ?? m.unit ?? ''}</span>
                            </div>
                          ))}
                      </div>
                    ) : (
                      <span className="text-ink-3">Sem leitura nos últimos 90 dias</span>
                    )}
                  </td>
                  <td className="tabular whitespace-nowrap text-ink-2">{dateTime(d.lastReadingTime)}</td>
                  <td className="whitespace-nowrap text-ink-2" title={dateTime(d.lastReceivedAt)}>
                    {ago(d.lastReceivedAt)}
                  </td>
                  <td>
                    <StatusPill status={d.status} />
                  </td>
                  <td className="text-ink-2">{d.connectionName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

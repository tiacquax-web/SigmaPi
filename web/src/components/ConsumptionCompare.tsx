import { useQuery } from '@tanstack/react-query';
import { Download, Plus, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, downloadCsv } from '../lib/api';
import {
  DAY_PRESETS,
  PERIOD_PRESETS,
  dayPreset,
  periodLabel,
  periodPreset,
  rangeParam,
  slotAxisLabel,
  slotKeyLabel,
  variationText,
  type CompareMode,
  type DayPreset,
  type PeriodPresetKey,
  type RangeSpec,
} from '../lib/compare';
import { inputDate, num, utilityLabel } from '../lib/format';
import type { CompareResult } from '../lib/types';
import { SeriesLegend, volumeScale } from './analysisCharts';
import { Empty, ErrorBox, Segmented, Spinner, useToast } from './ui';

const COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)'];
const MAX = 4;

const axisProps = {
  stroke: 'var(--axis)',
  tick: { fill: 'var(--ink-3)', fontSize: 11 },
  tickLine: false,
  axisLine: false,
} as const;

type Sort = 'total' | 'up' | 'down' | 'name';

/**
 * Comparação de consumo entre dias (hora a hora) ou períodos (dia a dia), para medidores ou
 * reservatórios. O primeiro período é o principal; os outros servem de base de comparação.
 */
export function ConsumptionCompare({ kind, initialId, condominiumId: fixedCondo }: { kind: 'meter' | 'reservoir'; initialId?: string; condominiumId?: string }) {
  const toast = useToast();
  const [mode, setMode] = useState<CompareMode>('days');
  const [dayP, setDayP] = useState<DayPreset>('today-yesterday');
  const [perP, setPerP] = useState<PeriodPresetKey>('month');
  const [customDays, setCustomDays] = useState<string[]>(() => dayPreset('today-lastweek'));
  const [customRanges, setCustomRanges] = useState<RangeSpec[]>(() => periodPreset('week'));
  const [itemId, setItemId] = useState(initialId ?? '');
  const [condo, setCondo] = useState(fixedCondo ?? '');
  const [utility, setUtility] = useState<'water' | 'energy' | 'gas'>('water');
  const [view, setView] = useState<'each' | 'cumulative'>('each');
  const [sort, setSort] = useState<Sort>('total');

  const ranges: RangeSpec[] = useMemo(() => {
    if (mode === 'days') {
      const days = dayP === 'custom' ? customDays.filter(Boolean) : dayPreset(dayP);
      return days.map((d) => ({ from: d, to: d }));
    }
    return perP === 'custom' ? customRanges.filter((r) => r.from && r.to) : periodPreset(perP);
  }, [mode, dayP, perP, customDays, customRanges]);

  const query = {
    kind,
    periods: ranges.map(rangeParam).join(','),
    ids: itemId || undefined,
    condominiumId: condo || undefined,
    utility: kind === 'meter' ? utility : undefined,
  };
  const { data, isLoading, error } = useQuery({
    queryKey: ['compare', query],
    queryFn: () => api.get<CompareResult>('/admin/reports/compare', query),
    enabled: ranges.length > 0,
    refetchInterval: 5 * 60_000,
  });

  const condos = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of data?.available ?? []) if (a.condominiumId && a.condominium) m.set(a.condominiumId, a.condominium);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  }, [data?.available]);
  const options = (data?.available ?? []).filter((a) => !condo || a.condominiumId === condo);

  const noun = kind === 'meter' ? 'medidores' : 'reservatórios';
  const maxV = Math.max(0, ...(data?.periods ?? []).flatMap((p) => p.slots.map((s) => s.value ?? 0)));
  const sc = data ? volumeScale(view === 'cumulative' ? Math.max(0, ...data.periods.map((p) => p.total ?? 0)) : maxV, data.unit === 'm³' ? 'm3' : data.unit) : { k: 1, unit: '' };
  const totalSc = data ? volumeScale(Math.max(0, ...data.periods.map((p) => p.total ?? 0)), data.unit === 'm³' ? 'm3' : data.unit) : { k: 1, unit: '' };

  const rows = useMemo(() => {
    if (!data) return [];
    const len = Math.max(...data.periods.map((p) => p.slots.length));
    const acc = data.periods.map(() => 0);
    const lastWithData = data.periods.map((p) => p.slots.reduce((last, s, i) => (s.value !== null ? i : last), -1));
    return Array.from({ length: len }, (_, i) => {
      const r: Record<string, number | string | null> = {
        i,
        x: slotAxisLabel(data.bucket, i, data.periods[0]?.slots[0]?.key),
      };
      data.periods.forEach((p, j) => {
        const s = p.slots[i];
        r[`k${j}`] = s?.key ?? null;
        if (s?.value !== null && s?.value !== undefined) acc[j] += s.value;
        if (view === 'cumulative') r[`p${j}`] = s && i <= lastWithData[j] ? acc[j] * sc.k : null;
        // O intervalo em andamento (hora/dia de agora) ainda está incompleto: fica fora do gráfico por intervalo.
        else if (j === 0 && !data.firstComplete && i >= data.completedSlots) r[`p${j}`] = null;
        else r[`p${j}`] = s?.value === null || s?.value === undefined ? null : s.value * sc.k;
      });
      return r;
    });
  }, [data, view, sc.k]);

  const items = useMemo(() => {
    const list = [...(data?.items ?? [])];
    if (sort === 'name')
      list.sort((a, b) => `${a.condominium ?? ''} ${a.unitLabel ?? ''} ${a.name}`.localeCompare(`${b.condominium ?? ''} ${b.unitLabel ?? ''} ${b.name}`, 'pt-BR'));
    if (sort === 'up') list.sort((a, b) => (b.variationPercent ?? -Infinity) - (a.variationPercent ?? -Infinity));
    if (sort === 'down') list.sort((a, b) => (a.variationPercent ?? Infinity) - (b.variationPercent ?? Infinity));
    return list;
  }, [data?.items, sort]);

  const labels = (data?.periods ?? ranges).map((p) => periodLabel({ from: p.from, to: p.to }));
  const partial = data && !data.firstComplete && data.periods.length > 1;
  const cutLabel =
    data && partial
      ? data.bucket === 'hour'
        ? `até ${String(data.completedSlots % 24).padStart(2, '0')}h`
        : `nos primeiros ${data.completedSlots} dia${data.completedSlots === 1 ? '' : 's'}`
      : '';
  const useBars = data?.bucket === 'day' && view === 'each' && (rows.length <= 31 || data.periods.length === 1);
  const fmtVal = (v: number | null | undefined, s = totalSc) => (v === null || v === undefined ? '—' : `${num(v * s.k, s.k === 1000 ? 0 : 2)} ${s.unit}`);

  async function exportCsv() {
    try {
      await downloadCsv('/admin/reports/compare', query, `sigmapi-comparativo-${kind === 'meter' ? 'medidores' : 'reservatorios'}-${inputDate(new Date())}.csv`);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: 'days', label: 'Comparar dias (hora a hora)' },
              { value: 'periods', label: 'Comparar períodos (dia a dia)' },
            ]}
          />
          <select
            className="input h-9 w-auto max-w-[300px]"
            aria-label="Atalho"
            value={mode === 'days' ? dayP : perP}
            onChange={(e) => (mode === 'days' ? setDayP(e.target.value as DayPreset) : setPerP(e.target.value as PeriodPresetKey))}
          >
            {(mode === 'days' ? DAY_PRESETS : PERIOD_PRESETS).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <button className="btn ml-auto h-9" onClick={exportCsv} disabled={!data}>
            <Download size={14} /> Planilha
          </button>
        </div>

        {mode === 'days' && dayP === 'custom' && (
          <div className="flex flex-wrap items-center gap-2">
            {customDays.map((d, i) => (
              <span key={i} className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: COLORS[i] }} />
                <input
                  className="input h-9 w-[150px]"
                  type="date"
                  aria-label={`Dia ${i + 1}`}
                  value={d}
                  max={inputDate(new Date())}
                  onChange={(e) => setCustomDays(customDays.map((x, j) => (j === i ? e.target.value : x)))}
                />
                {customDays.length > 1 && (
                  <button className="btn btn-ghost p-1" aria-label="Remover dia" onClick={() => setCustomDays(customDays.filter((_, j) => j !== i))}>
                    <X size={14} />
                  </button>
                )}
              </span>
            ))}
            {customDays.length < MAX && (
              <button className="btn h-9" onClick={() => setCustomDays([...customDays, inputDate(new Date(Date.now() - (customDays.length + 1) * 86_400_000))])}>
                <Plus size={14} /> Dia
              </button>
            )}
          </div>
        )}

        {mode === 'periods' && perP === 'custom' && (
          <div className="flex flex-wrap items-center gap-3">
            {customRanges.map((r, i) => (
              <span key={i} className="inline-flex items-center gap-1 text-sm">
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: COLORS[i] }} />
                <input
                  className="input h-9 w-[140px]"
                  type="date"
                  aria-label={`Início ${i + 1}`}
                  value={r.from}
                  max={r.to || undefined}
                  onChange={(e) => setCustomRanges(customRanges.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))}
                />
                <span className="text-ink-3">a</span>
                <input
                  className="input h-9 w-[140px]"
                  type="date"
                  aria-label={`Fim ${i + 1}`}
                  value={r.to}
                  min={r.from || undefined}
                  onChange={(e) => setCustomRanges(customRanges.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))}
                />
                {customRanges.length > 1 && (
                  <button className="btn btn-ghost p-1" aria-label="Remover período" onClick={() => setCustomRanges(customRanges.filter((_, j) => j !== i))}>
                    <X size={14} />
                  </button>
                )}
              </span>
            ))}
            {customRanges.length < MAX && (
              <button className="btn h-9" onClick={() => setCustomRanges([...customRanges, customRanges[customRanges.length - 1] ?? periodPreset('week')[1]])}>
                <Plus size={14} /> Período
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {kind === 'meter' && (
            <Segmented
              value={utility}
              onChange={(v) => {
                setUtility(v);
                setItemId('');
              }}
              options={(['water', 'energy', 'gas'] as const).map((u) => ({
                value: u,
                label: utilityLabel[u],
              }))}
            />
          )}
          {!fixedCondo && condos.length > 0 && (
            <select
              className="input h-9 w-auto max-w-[260px]"
              aria-label="Condomínio"
              value={condo}
              onChange={(e) => {
                setCondo(e.target.value);
                setItemId('');
              }}
            >
              <option value="">Todos os condomínios</option>
              {condos.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <select className="input h-9 w-auto max-w-[320px]" aria-label={kind === 'meter' ? 'Medidor' : 'Reservatório'} value={itemId} onChange={(e) => setItemId(e.target.value)}>
            <option value="">{kind === 'meter' ? 'Todos os medidores (soma, sem o geral)' : 'Todos os reservatórios (soma)'}</option>
            {options.map((a) => (
              <option key={a.id} value={a.id}>
                {[a.unitLabel ? `Unid. ${a.unitLabel}` : null, a.name, a.code && a.code !== a.name ? a.code : null, a.mainMeter ? '(geral)' : null].filter(Boolean).join(' · ')}
                {!condo && a.condominium ? ` (${a.condominium})` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error ? (
        <ErrorBox error={error} />
      ) : isLoading || !data ? (
        ranges.length ? (
          <Spinner />
        ) : (
          <div className="card">
            <Empty title="Escolha pelo menos um dia ou período" />
          </div>
        )
      ) : !data.available.length ? (
        <div className="card">
          <Empty title={`Nenhum ${kind === 'meter' ? 'medidor' : 'reservatório'} com sensor para comparar`}>
            {kind === 'meter' ? 'Associe os medidores aos dispositivos das integrações.' : 'Associe o sensor de nível ao reservatório.'}
          </Empty>
        </div>
      ) : (
        <>
          <div className={`grid gap-3 ${data.periods.length > 2 ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2'}`}>
            {data.periods.map((p, i) => (
              <div key={i} className="card p-4">
                <div className="flex items-center gap-2 text-xs text-ink-2">
                  <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: COLORS[i] }} />
                  <span className="font-medium text-ink">{labels[i]}</span>
                  {i === 0 && data.periods.length > 1 && <span className="text-ink-3">principal</span>}
                  {!p.complete && <span className="text-ink-3">em andamento</span>}
                </div>
                <div className="tabular mt-1.5 text-2xl font-semibold">{fmtVal(p.total)}</div>
                <div className="mt-1 space-y-0.5 text-xs text-ink-2">
                  {partial && (
                    <div>
                      {cutLabel}: <span className="tabular font-medium text-ink">{fmtVal(p.sameTime)}</span>
                    </div>
                  )}
                  {data.bucket === 'day' && (
                    <div>
                      Média por dia: <span className="tabular">{fmtVal(p.dailyAverage)}</span>
                    </div>
                  )}
                  {p.peak && (
                    <div>
                      Pico: <span className="tabular">{fmtVal(p.peak.value)}</span> em {slotKeyLabel(p.peak.key)}
                    </div>
                  )}
                  {i > 0 && (
                    <div className={toneOf(p.variationPercent)}>
                      {labels[0]}: {variationText(p.variationPercent)}
                      {p.variationPercent !== null && partial ? ` ${cutLabel}` : ''}
                    </div>
                  )}
                  {p.total === null && <div className="text-ink-3">Sem leituras neste período</div>}
                </div>
              </div>
            ))}
          </div>

          <div className="card p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <SeriesLegend
                items={data.periods.map((_, i) => ({
                  label: labels[i],
                  color: COLORS[i],
                  kind: useBars ? 'bar' : 'line',
                }))}
              />
              <Segmented
                value={view}
                onChange={setView}
                options={[
                  {
                    value: 'each',
                    label: data.bucket === 'hour' ? 'Por hora' : 'Por dia',
                  },
                  { value: 'cumulative', label: 'Acumulado' },
                ]}
              />
            </div>
            <ResponsiveContainer width="100%" height={300}>
              {useBars ? (
                <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="18%" barGap={1}>
                  <CartesianGrid stroke="var(--grid)" vertical={false} />
                  <XAxis dataKey="x" minTickGap={16} {...axisProps} />
                  <YAxis width={56} tickFormatter={(v) => num(v, 1)} {...axisProps} />
                  <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={(props) => <Tip {...props} labels={labels} unit={sc.unit} />} />
                  {data.periods.map((_, i) => (
                    <Bar key={i} dataKey={`p${i}`} fill={COLORS[i]} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  ))}
                </BarChart>
              ) : (
                <LineChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="var(--grid)" vertical={false} />
                  <XAxis dataKey="x" minTickGap={16} {...axisProps} />
                  <YAxis width={56} tickFormatter={(v) => num(v, 1)} {...axisProps} />
                  <Tooltip content={(props) => <Tip {...props} labels={labels} unit={sc.unit} />} />
                  {data.periods.map((_, i) => (
                    <Line
                      key={i}
                      dataKey={`p${i}`}
                      stroke={COLORS[i]}
                      strokeWidth={i === 0 ? 2.5 : 1.75}
                      strokeDasharray={i === 0 ? undefined : i === 1 ? undefined : '5 4'}
                      dot={false}
                      isAnimationActive={false}
                      activeDot={{
                        r: 4,
                        strokeWidth: 2,
                        stroke: 'var(--surface)',
                      }}
                    />
                  ))}
                </LineChart>
              )}
            </ResponsiveContainer>
            <div className="mt-1 flex flex-wrap justify-between gap-2 text-[11px] text-ink-3">
              <span>
                {kind === 'reservoir'
                  ? 'Saída de água estimada pela descida do nível (o enchimento pela bomba não conta).'
                  : `${utilityLabel[(data.utility ?? 'water') as 'water']}: diferença entre leituras do totalizador.`}{' '}
                Os períodos ficam alinhados pela posição ({data.bucket === 'hour' ? 'mesma hora do dia' : '1º dia com 1º dia'}
                ).
              </span>
              <span>em {sc.unit}</span>
            </div>
          </div>

          {data.items.length > 1 && (
            <div className="card">
              <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
                <div className="text-sm font-medium">
                  Por {kind === 'meter' ? 'medidor' : 'reservatório'}{' '}
                  <span className="font-normal text-ink-3">
                    ({data.items.length} {noun})
                  </span>
                </div>
                <select className="input ml-auto h-9 w-auto" aria-label="Ordenar" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                  <option value="total">Maior consumo</option>
                  <option value="up">Maior aumento</option>
                  <option value="down">Maior queda</option>
                  <option value="name">Nome</option>
                </select>
              </div>
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{kind === 'meter' ? 'Medidor' : 'Reservatório'}</th>
                      {data.periods.map((_, i) => (
                        <th key={i} className="text-right">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="inline-block h-2 w-2 rounded-full" style={{ background: COLORS[i] }} />
                            {labels[i]}
                            {partial ? ` (${cutLabel})` : ''}
                          </span>
                        </th>
                      ))}
                      {data.periods.length > 1 && <th className="text-right">Variação</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((it) => {
                      const vals = partial ? it.sameTime : it.totals;
                      return (
                        <tr key={it.id} className="cursor-pointer" onClick={() => setItemId(it.id)} title="Ver só este">
                          <td>
                            <div className="font-medium">
                              {it.unitLabel ? `Unid. ${it.unitLabel} · ` : ''}
                              {it.name}
                            </div>
                            <div className="text-xs text-ink-3">{[it.code !== it.name ? it.code : null, it.condominium].filter(Boolean).join(' · ')}</div>
                          </td>
                          {vals.map((v, i) => (
                            <td key={i} className="tabular text-right">
                              {fmtVal(v)}
                            </td>
                          ))}
                          {data.periods.length > 1 && (
                            <td
                              className={`tabular text-right font-medium ${toneOf(it.variationPercent)}`}
                            >
                              {it.variationPercent === null ? '—' : variationText(it.variationPercent)}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {itemId && (
            <button className="btn" onClick={() => setItemId('')}>
              Voltar para todos os {noun}
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** Aumento em laranja, queda em verde, sem mudança/sem base em cinza. */
function toneOf(v: number | null) {
  return v === null ? 'text-ink-3' : v > 0 ? 'text-serious' : v < 0 ? 'text-good-ink' : 'text-ink-2';
}

function Tip({ active, payload, labels, unit }: { active?: boolean; payload?: readonly { payload?: unknown }[]; labels: string[]; unit: string }) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload as Record<string, number | string | null>;
  return (
    <div className="card px-3 py-2 text-xs">
      {labels.map((_, i) =>
        r[`k${i}`] ? (
          <div key={i} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-ink-2">
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: COLORS[i] }} />
              {slotKeyLabel(String(r[`k${i}`]))}
            </span>
            <span className="tabular font-semibold">
              {r[`p${i}`] === null || r[`p${i}`] === undefined ? '—' : num(Number(r[`p${i}`]), 2)} <span className="font-normal text-ink-3">{unit}</span>
            </span>
          </div>
        ) : null,
      )}
    </div>
  );
}

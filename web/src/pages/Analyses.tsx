import { PrintHeader } from '../components/PrintHeader';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2, Coins, Download, Droplet, Info, Printer, Settings2, Sigma, Target, TrendingUp, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { DailyCompareChart, DailyLineChart, HourProfileChart, ShareBar, WeekHeatmap } from '../components/analysisCharts';
import { initialPeriod, PeriodPicker, resolvePeriod, type PeriodState } from '../components/PeriodPicker';
import { Card, Empty, ErrorBox, PageHeader, Segmented, Spinner, StatTile } from '../components/ui';
import { findings, money, vol, type Finding } from '../lib/analysis';
import { api } from '../lib/api';
import { hours, num, pct, utilityLabel } from '../lib/format';
import type { Analysis, AnalysisRankRow, RankFlag, Utility } from '../lib/types';
import { AttentionNow } from './AttentionNow';
import { useCondos } from './Condominiums';

type Tab = 'consumo' | 'unidades' | 'reservatorios' | 'agora';

export function AnalysesPage() {
  const [tab, setTab] = useState<Tab>('consumo');
  const [condoId, setCondoId] = useState('');
  const [utility, setUtility] = useState<Utility>('water');
  const [period, setPeriod] = useState<PeriodState>({ ...initialPeriod(), preset: '30d' });
  const condos = useCondos();
  const condo = condos.data?.find((c) => c.id === condoId);
  const r = resolvePeriod(period, condo?.billingDay ?? 1);
  const query = { from: r.from.toISOString(), to: r.to.toISOString(), condominiumId: condoId || undefined, utility };
  const { data, isLoading, error } = useQuery({
    queryKey: ['analysis', query.from.slice(0, 13), query.to.slice(0, 13), condoId, utility],
    queryFn: () => api.get<Analysis>('/admin/insights/analysis', query),
    refetchInterval: 300_000,
  });

  return (
    <>
      <PrintHeader condominiumId={condoId || undefined} />
      <PageHeader
        title="Análises"
        subtitle="Consumo, comparativos, perfil de uso, vazamentos, previsão e reservatórios, calculados a partir das leituras."
        actions={
          <button className="btn" onClick={() => window.print()}>
            <Printer size={15} /> Imprimir / PDF
          </button>
        }
      />
      <div className="card mb-4 flex flex-wrap items-end gap-4 p-4 print:hidden">
        <label>
          <span className="label">Condomínio</span>
          <select className="input h-9 min-w-[220px]" value={condoId} onChange={(e) => setCondoId(e.target.value)}>
            {(condos.data?.length ?? 0) !== 1 && <option value="">Todos</option>}
            {condos.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div>
          <span className="label">Medição</span>
          <Segmented
            value={utility}
            onChange={setUtility}
            options={(['water', 'energy', 'gas'] as Utility[]).map((u) => ({ value: u, label: utilityLabel[u] }))}
          />
        </div>
        <div>
          <span className="label">Período</span>
          <PeriodPicker value={period} onChange={setPeriod} billingDay={condo?.billingDay ?? 1} extended />
        </div>
      </div>

      <div className="mb-4 print:hidden">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'consumo', label: 'Consumo' },
            { value: 'unidades', label: `Unidades${data ? ` (${data.ranking.length})` : ''}` },
            { value: 'reservatorios', label: `Reservatórios${data ? ` (${data.reservoirs.length})` : ''}` },
            { value: 'agora', label: 'Atenção agora' },
          ]}
        />
      </div>

      {tab === 'agora' ? (
        <AttentionNow />
      ) : error ? (
        <ErrorBox error={error} />
      ) : isLoading || !data ? (
        <Spinner label="Calculando análises…" />
      ) : tab === 'consumo' ? (
        <ConsumptionTab a={data} condoId={condoId} />
      ) : tab === 'unidades' ? (
        <UnitsTab a={data} />
      ) : (
        <ReservoirsTab a={data} />
      )}
    </>
  );
}

// ---------------------------------------------------------------- consumo
function ConsumptionTab({ a, condoId }: { a: Analysis; condoId: string }) {
  const u = a.scope.unit;
  const k = a.kpis;
  const list = useMemo(() => findings(a), [a]);
  const water = a.scope.utility === 'water';
  const anyTariff = a.condominiums.some((c) => c.tariff !== null);
  const leakCost = a.condominiums.length === 1 && a.condominiums[0].tariff ? k.leakLossDaily * 30 * a.condominiums[0].tariff : null;
  const balance = a.condominiums.filter((c) => c.mainTotal !== null);

  if (!k.metersTotal) {
    return (
      <div className="card">
        <Empty icon={<Sigma size={28} />} title={`Nenhum medidor de ${utilityLabel[a.scope.utility].toLowerCase()} ${condoId ? 'neste condomínio' : 'cadastrado'}`}>
          Vincule os medidores às unidades na tela do condomínio para ver as análises.
        </Empty>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        <StatTile
          label="Consumo no período"
          value={vol(k.total, u).split(' ')[0]}
          unit={vol(k.total, u).split(' ')[1]}
          icon={<Droplet size={17} />}
          hint={<Variation v={k.variationPercent} suffix={`vs. ${vol(k.previousTotal, u)} no período anterior`} />}
        />
        <StatTile label="Média por dia" value={vol(k.dailyAverage, u).split(' ')[0]} unit={vol(k.dailyAverage, u).split(' ')[1]} icon={<TrendingUp size={17} />} hint={k.peakDay ? `Pico: ${vol(k.peakDay.value, u)} em ${fmtDay(k.peakDay.date)}` : undefined} />
        <StatTile
          label="Média por unidade/dia"
          value={water && k.perUnitDaily !== null ? num(k.perUnitDaily * 1000, 0) : num(k.perUnitDaily, 2)}
          unit={water ? 'L' : u}
          icon={<Users size={17} />}
          hint={`${k.metersReporting} de ${k.metersTotal} medidores com leitura`}
        />
        <StatTile
          label="Previsão do ciclo"
          value={vol(a.forecast.projected, u).split(' ')[0]}
          unit={vol(a.forecast.projected, u).split(' ')[1]}
          icon={<Target size={17} />}
          hint={`Ciclo de ${fmtDate(a.forecast.cycleStart)} a ${fmtDate(new Date(new Date(a.forecast.cycleEnd).getTime() - 1).toISOString())}. Já foram ${vol(a.forecast.toDate, u)}.`}
        />
        <StatTile
          label="Custo estimado"
          value={k.cost !== null ? money(k.cost) : '—'}
          icon={<Coins size={17} />}
          hint={
            anyTariff ? (
              'Tarifa cadastrada no condomínio × consumo do período'
            ) : (
              <span>
                Cadastre a tarifa em{' '}
                {condoId ? (
                  <Link className="text-accent hover:underline" to={`/condominios/${condoId}?aba=personalizar`}>
                    Ajustes do condomínio
                  </Link>
                ) : (
                  'Ajustes do condomínio'
                )}
              </span>
            )
          }
        />
        <StatTile
          label="Perda por vazamento"
          tone={k.leakLossDaily > 0 ? 'critical' : 'good'}
          value={k.leakLossDaily > 0 ? vol(k.leakLossDaily * 30, u).split(' ')[0] : '0'}
          unit={k.leakLossDaily > 0 ? `${vol(k.leakLossDaily * 30, u).split(' ')[1]}/mês` : u === 'm3' ? 'L' : u}
          icon={k.leakLossDaily > 0 ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />}
          hint={k.leakLossDaily > 0 ? `${vol(k.leakLossDaily, u)} por dia${leakCost ? `, cerca de ${money(leakCost)} por mês` : ''}` : 'Nenhuma unidade com consumo contínuo de madrugada'}
        />
      </div>

      {list.length > 0 && (
        <Card title="O que os dados mostram">
          <ul className="space-y-2.5">
            {list.map((f, i) => (
              <FindingRow key={i} f={f} />
            ))}
          </ul>
        </Card>
      )}

      <Card title="Consumo por dia" actions={<span className="text-xs text-ink-3">{fmtDate(a.period.from)} a {fmtDate(new Date(new Date(a.period.to).getTime() - 1).toISOString())}</span>}>
        {a.daily.some((d) => d.value !== null) ? <DailyCompareChart data={a.daily} unit={u} /> : <Empty title="Sem consumo calculado no período" />}
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Perfil por hora do dia">
          {a.hourlyProfile.some((p) => p.weekday !== null || p.weekend !== null) ? (
            <HourProfileChart data={a.hourlyProfile} unit={u} />
          ) : (
            <Empty title="Sem leituras de hora em hora">Os medidores deste período mandam leitura só uma vez por dia.</Empty>
          )}
        </Card>
        <Card title="Quando se consome: dia da semana × hora">
          {a.heatmap.length ? (
            <>
              <p className="mb-3 text-xs text-ink-2">Média de consumo em cada hora. Mostra rotina, horários de pico e consumo fora de hora.</p>
              <WeekHeatmap data={a.heatmap} unit={u} />
            </>
          ) : (
            <Empty title="Sem leituras de hora em hora" />
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Vazão mínima de madrugada">
          <p className="mb-3 text-xs text-ink-2">Menor consumo por hora entre 2h e 5h, somando as unidades. Nesse horário quase ninguém usa água: se a linha sobe e não volta, há vazamento crescendo.</p>
          {a.nightFlow.length ? <DailyLineChart data={a.nightFlow} unit={u} /> : <Empty title="Sem leituras de madrugada" />}
        </Card>
        <Card title="Medidor geral × soma das unidades">
          {balance.length ? (
            <div className="space-y-5">
              {balance.map((c) => (
                <BalanceRow key={c.id} c={c} unit={u} />
              ))}
            </div>
          ) : (
            <div className="space-y-2 text-sm text-ink-2">
              <p>Marque o hidrômetro de entrada do condomínio como medidor geral para comparar com a soma das unidades e descobrir água que ninguém está medindo (áreas comuns, vazamentos na prumada, medidores parados).</p>
              {condoId && (
                <Link className="btn" to={`/condominios/${condoId}?aba=personalizar`}>
                  <Settings2 size={14} /> Marcar medidor geral
                </Link>
              )}
            </div>
          )}
        </Card>
      </div>

      {a.condominiums.length > 1 && <CondoCompare a={a} />}
    </div>
  );
}

function FindingRow({ f }: { f: Finding }) {
  const icon = {
    critical: <AlertTriangle size={15} className="text-critical" />,
    warning: <AlertTriangle size={15} className="text-warning" />,
    good: <CheckCircle2 size={15} className="text-good" />,
    info: <Info size={15} className="text-accent" />,
  }[f.tone];
  return (
    <li className="flex gap-2.5 text-sm">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span>{f.text}</span>
    </li>
  );
}

function Variation({ v, suffix }: { v: number | null; suffix?: string }) {
  if (v === null) return <span>{suffix ?? 'Sem base de comparação'}</span>;
  const up = v > 0;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span className={`inline-flex items-center font-medium ${up ? 'text-serious' : 'text-good'}`}>
        {up ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
        {num(Math.abs(v), 1)}%
      </span>
      {suffix}
    </span>
  );
}

function BalanceRow({ c, unit }: { c: Analysis['condominiums'][number]; unit: string }) {
  const main = c.mainTotal ?? 0;
  const unitsShare = main > 0 ? Math.min(100, (c.total / main) * 100) : 0;
  const bad = (c.unaccountedPercent ?? 0) >= 10;
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium">{c.name}</span>
        <span className={`tabular text-xs ${bad ? 'font-semibold text-warning' : 'text-ink-2'}`}>
          {c.unaccountedPercent === null ? '—' : `${num(c.unaccountedPercent, 1)}% não individualizado`}
        </span>
      </div>
      <div className="flex h-3 overflow-hidden rounded-full bg-surface-3">
        <div className="h-3 bg-[var(--s1)]" style={{ width: `${unitsShare}%` }} />
        {unitsShare < 100 && <div className="ml-[2px] h-3 flex-1" style={{ background: 'repeating-linear-gradient(45deg, var(--warning) 0 3px, transparent 3px 6px)' }} />}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-4 text-xs text-ink-2">
        <span>Geral: {vol(c.mainTotal, unit)}</span>
        <span>Unidades: {vol(c.total, unit)}</span>
        <span>Diferença: {vol(c.unaccounted, unit)}</span>
        {c.tariff && c.unaccounted !== null && c.unaccounted > 0 && <span>≈ {money(c.unaccounted * c.tariff)}</span>}
      </div>
    </div>
  );
}

function CondoCompare({ a }: { a: Analysis }) {
  const u = a.scope.unit;
  const water = a.scope.utility === 'water';
  const rows = [...a.condominiums].filter((c) => c.meters > 0).sort((x, y) => (y.perUnitDaily ?? 0) - (x.perUnitDaily ?? 0));
  if (rows.length < 2) return null;
  return (
    <Card title="Comparativo entre condomínios" bodyClass="overflow-x-auto p-0">
      <table className="table">
        <thead>
          <tr>
            <th>Condomínio</th>
            <th className="text-right">Unidades</th>
            <th className="text-right">Consumo</th>
            <th className="text-right">Variação</th>
            <th className="text-right">Por unidade/dia</th>
            <th className="text-right">Custo</th>
            <th className="text-right">Não individualizado</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <td className="font-medium">
                <Link className="hover:underline" to={`/condominios/${c.id}`}>
                  {c.name}
                </Link>
              </td>
              <td className="tabular text-right">{c.units}</td>
              <td className="tabular text-right">{vol(c.total, u)}</td>
              <td className="text-right text-xs">
                <Variation v={c.variationPercent} />
              </td>
              <td className="tabular text-right">{water && c.perUnitDaily !== null ? `${num(c.perUnitDaily * 1000, 0)} L` : num(c.perUnitDaily, 2)}</td>
              <td className="tabular text-right">{money(c.cost)}</td>
              <td className="tabular text-right">{pct(c.unaccountedPercent, 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

// ---------------------------------------------------------------- unidades
const FLAG: Record<RankFlag, { label: string; cls: string; help: string }> = {
  vazamento: { label: 'Vazamento?', cls: 'bg-critical/10 text-critical', help: 'Consumo em todas as horas de madrugada nas últimas 3 noites' },
  alto: { label: 'Muito acima', cls: 'bg-warning/15 text-warning', help: 'Dobro ou mais da unidade típica (mediana)' },
  subiu: { label: 'Subiu', cls: 'bg-serious/10 text-serious', help: 'Mais de 50% acima do período anterior' },
  sem_leitura: { label: 'Sem leitura', cls: 'bg-surface-3 text-ink-2', help: 'Nenhum consumo calculado no período' },
};

type SortKey = 'total' | 'variationPercent' | 'dailyAverage' | 'nightBase';

function UnitsTab({ a }: { a: Analysis }) {
  const u = a.scope.unit;
  const water = a.scope.utility === 'water';
  const [search, setSearch] = useState('');
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [sort, setSort] = useState<SortKey>('total');
  const rows = a.ranking
    .filter((r) => !onlyFlagged || r.flags.length)
    .filter((r) => !search || `${r.unitLabel} ${r.code} ${r.name} ${r.condominium}`.toLowerCase().includes(search.toLowerCase()))
    .sort((x, y) => (y[sort] ?? -Infinity) - (x[sort] ?? -Infinity));
  const multi = new Set(a.ranking.map((r) => r.condominiumId)).size > 1;

  const exportCsv = () => {
    const head = ['condominio', 'unidade', 'medidor', 'consumo', 'periodo_anterior', 'variacao_pct', 'participacao_pct', 'media_dia', 'minimo_madrugada_por_hora', 'sinais', 'unidade_medida'];
    const lines = a.ranking.map((r) => [r.condominium ?? '', r.unitLabel ?? '', r.code, r.total, r.previous, r.variationPercent, r.share, r.dailyAverage, r.nightBase, r.flags.map((f) => FLAG[f].label).join(' / '), u === 'm3' ? 'm³' : u]);
    const esc = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v).replace('.', ',') : `"${String(v).replace(/"/g, '""')}"`);
    const csv = '﻿' + [head.join(';'), ...lines.map((l) => l.map(esc).join(';'))].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `sigmapi-unidades-${a.period.from.slice(0, 10)}-a-${a.period.to.slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const flagged = (f: RankFlag) => a.ranking.filter((r) => r.flags.includes(f)).length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {(['vazamento', 'alto', 'subiu', 'sem_leitura'] as RankFlag[]).map((f) => (
          <div key={f} className="card p-4">
            <div className="flex items-center justify-between">
              <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${FLAG[f].cls}`}>{FLAG[f].label}</span>
              <span className="text-2xl font-semibold">{flagged(f)}</span>
            </div>
            <div className="mt-2 text-xs text-ink-3">{FLAG[f].help}</div>
          </div>
        ))}
      </div>
      <Card
        title="Ranking de consumo"
        bodyClass="p-0"
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <input className="input h-8 w-44" placeholder="Buscar unidade…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <label className="flex items-center gap-1.5 text-xs text-ink-2">
              <input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} /> Só com sinal
            </label>
            <button className="btn h-8 text-xs" onClick={exportCsv}>
              <Download size={13} /> CSV
            </button>
          </div>
        }
      >
        {!rows.length ? (
          <Empty title="Nenhuma unidade com esse filtro" />
        ) : (
          <div className="scroll-thin max-h-[640px] overflow-auto">
            <table className="table">
              <thead className="sticky top-0 bg-surface">
                <tr>
                  <th>#</th>
                  <th>Unidade</th>
                  {multi && <th>Condomínio</th>}
                  <SortTh k="total" sort={sort} setSort={setSort}>
                    Consumo
                  </SortTh>
                  <th>Participação</th>
                  <SortTh k="variationPercent" sort={sort} setSort={setSort}>
                    Variação
                  </SortTh>
                  <SortTh k="dailyAverage" sort={sort} setSort={setSort}>
                    Média/dia
                  </SortTh>
                  <SortTh k="nightBase" sort={sort} setSort={setSort}>
                    Madrugada
                  </SortTh>
                  <th>Sinais</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <RankRow key={r.meterId} r={r} i={i} unit={u} water={water} multi={multi} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="text-xs text-ink-3">
        "Madrugada" é o menor consumo por hora entre 2h e 5h nas últimas 3 noites. Acima do limite do condomínio (padrão 1 L/h) indica vazamento ou torneira aberta. Medidores marcados como geral ficam fora do ranking.
      </p>
    </div>
  );
}

function SortTh({ k, sort, setSort, children }: { k: SortKey; sort: SortKey; setSort: (k: SortKey) => void; children: React.ReactNode }) {
  return (
    <th className="text-right">
      <button className={`uppercase hover:text-ink ${sort === k ? 'text-ink' : ''}`} style={{ font: 'inherit', letterSpacing: 'inherit' }} onClick={() => setSort(k)}>
        {children} {sort === k ? '↓' : ''}
      </button>
    </th>
  );
}

function RankRow({ r, i, unit, water, multi }: { r: AnalysisRankRow; i: number; unit: string; water: boolean; multi: boolean }) {
  return (
    <tr>
      <td className="tabular text-ink-3">{i + 1}</td>
      <td>
        {r.unitId ? (
          <Link className="font-medium hover:underline" to={`/unidades/${r.unitId}`}>
            {r.unitLabel ?? r.code}
          </Link>
        ) : (
          <Link className="font-medium hover:underline" to={`/dispositivos/${r.deviceId}`}>
            {r.unitLabel ?? r.code}
          </Link>
        )}
        <div className="text-xs text-ink-3">{r.code}</div>
      </td>
      {multi && <td className="text-ink-2">{r.condominium ?? '—'}</td>}
      <td className="tabular text-right font-medium">{vol(r.total, unit, 2)}</td>
      <td>
        <ShareBar value={r.share} />
      </td>
      <td className="text-right text-xs">
        <Variation v={r.variationPercent} />
      </td>
      <td className="tabular text-right">{water && r.dailyAverage !== null ? `${num(r.dailyAverage * 1000, 0)} L` : num(r.dailyAverage, 2)}</td>
      <td className="tabular text-right">{r.nightBase === null ? '—' : water ? `${num(r.nightBase * 1000, 1)} L/h` : num(r.nightBase, 3)}</td>
      <td>
        <div className="flex flex-wrap gap-1">
          {r.flags.map((f) => (
            <span key={f} title={FLAG[f].help} className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${FLAG[f].cls}`}>
              {FLAG[f].label}
            </span>
          ))}
        </div>
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------- reservatórios
function ReservoirsTab({ a }: { a: Analysis }) {
  if (!a.reservoirs.length) {
    return (
      <div className="card">
        <Empty title="Nenhum reservatório com sensor neste filtro" />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <Card title="Comportamento dos reservatórios no período" bodyClass="overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th>Reservatório</th>
              <th className="text-right">Agora</th>
              <th>Faixa no período</th>
              <th className="text-right">Abaixo do mínimo</th>
              <th className="text-right">Enchimentos</th>
              <th className="text-right">Saída média/dia</th>
              <th className="text-right">Entrada média/dia</th>
              <th className="text-right">Atinge o mínimo em</th>
            </tr>
          </thead>
          <tbody>
            {a.reservoirs.map((r) => (
              <tr key={r.reservoirId}>
                <td>
                  <div className="font-medium">{r.name}</div>
                  <div className="text-xs text-ink-3">
                    {num(r.capacityLiters / 1000, 1)} m³ · mínimo {num(r.minLevelPercent, 0)}%
                  </div>
                </td>
                <td className="tabular text-right">
                  {pct(r.levelPercent, 0)}
                  <div className="text-xs text-ink-3">{{ esvaziando: 'Esvaziando', enchendo: 'Enchendo', estavel: 'Estável', sem_dados: 'Sem dados' }[r.status]}</div>
                </td>
                <td>
                  <LevelRange r={r} />
                </td>
                <td className={`tabular text-right ${(r.timeBelowMinPercent ?? 0) >= 5 ? 'font-semibold text-warning' : ''}`}>
                  {pct(r.timeBelowMinPercent, 1)}
                  <div className="text-xs font-normal text-ink-3">{r.hoursBelowMin ? hours(r.hoursBelowMin) : 'nenhuma vez'}</div>
                </td>
                <td className="tabular text-right">{r.refills ?? '—'}</td>
                <td className="tabular text-right">{r.outflowLitersPerDay === null ? '—' : `${num(r.outflowLitersPerDay / 1000, 1)} m³`}</td>
                <td className="tabular text-right">{r.inflowLitersPerDay === null ? '—' : `${num(r.inflowLitersPerDay / 1000, 1)} m³`}</td>
                <td className={`tabular text-right ${r.hoursToMinimum !== null && r.hoursToMinimum < 6 ? 'font-semibold text-critical' : ''}`}>{hours(r.hoursToMinimum)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <p className="text-xs text-ink-3">Saída e entrada são estimadas pela variação do nível a cada 15 minutos × capacidade. Saída diária é o quanto o prédio consumiu da caixa; entrada é o quanto a bomba ou a concessionária repôs.</p>
    </div>
  );
}

function LevelRange({ r }: { r: Analysis['reservoirs'][number] }) {
  if (r.minLevel === null || r.maxLevel === null) return <span className="text-ink-3">—</span>;
  return (
    <div className="w-40">
      <div className="relative h-2 rounded-full bg-surface-3">
        <div className="absolute h-2 rounded-full bg-[var(--s1)] opacity-40" style={{ left: `${r.minLevel}%`, width: `${Math.max(1, r.maxLevel - r.minLevel)}%` }} />
        {r.avgLevel !== null && <div className="absolute -top-0.5 h-3 w-0.5 rounded bg-[var(--s1)]" style={{ left: `${r.avgLevel}%` }} />}
        <div className="absolute -top-1 h-4 w-px bg-critical" style={{ left: `${r.minLevelPercent}%` }} title="Mínimo" />
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-ink-3">
        <span>{num(r.minLevel, 0)}%</span>
        <span>média {num(r.avgLevel, 0)}%</span>
        <span>{num(r.maxLevel, 0)}%</span>
      </div>
    </div>
  );
}

function fmtDay(d: string) {
  return new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}
function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('pt-BR');
}



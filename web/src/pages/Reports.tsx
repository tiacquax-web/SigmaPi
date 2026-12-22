import { useQuery } from '@tanstack/react-query';
import { FileBarChart, Printer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { BarsChart, RankBars } from '../components/charts';
import { ExportButtons } from '../components/ExportButtons';
import { PrintHeader } from '../components/PrintHeader';
import { Card, Empty, ErrorBox, PageHeader, Segmented, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, num } from '../lib/format';
import { useMeters, useReservoirs } from '../lib/queries';
import type { Bucket, ConsumptionReport, TableReport } from '../lib/types';

type Kind = 'consumption' | 'reservoirs' | 'alerts';
type Preset = 'today' | '7d' | '30d' | 'month' | 'custom';

const FILE: Record<Kind, string> = { consumption: 'consumo', reservoirs: 'reservatorios', alerts: 'alertas' };

const BUCKETS: { value: Bucket; label: string }[] = [
  { value: '15 minutes', label: '15 minutos' },
  { value: '1 hour', label: 'Hora' },
  { value: '1 day', label: 'Dia' },
  { value: '1 week', label: 'Semana' },
  { value: '1 month', label: 'Mês' },
];

function range(p: Preset, from: string, to: string) {
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (p === 'today') return { from: start, to: now };
  if (p === '7d') return { from: new Date(start.getTime() - 6 * 86400_000), to: now };
  if (p === '30d') return { from: new Date(start.getTime() - 29 * 86400_000), to: now };
  if (p === 'month') return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: now };
  return { from: from ? new Date(`${from}T00:00:00`) : start, to: to ? new Date(`${to}T23:59:59`) : now };
}

const labels: Record<string, string> = {
  medidor: 'Medidor',
  nome: 'Nome',
  unidade_consumidora: 'Unidade',
  grupo: 'Grupo',
  periodo: 'Período',
  consumo: 'Consumo',
  leitura: 'Leitura',
  unidade: 'Un.',
  reservatorio: 'Reservatório',
  nivel_min_pct: 'Nível mín. %',
  nivel_medio_pct: 'Nível médio %',
  nivel_max_pct: 'Nível máx. %',
  abaixo_do_minimo: 'Abaixo do mínimo',
  regra: 'Regra',
  severidade: 'Severidade',
  status: 'Situação',
  quantidade: 'Quantidade',
  duracao_media_min: 'Duração média (min)',
};

export function ReportsPage() {
  const [kind, setKind] = useState<Kind>('consumption');
  const [preset, setPreset] = useState<Preset>('7d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [bucket, setBucket] = useState<Bucket>('1 day');
  const [group, setGroup] = useState('');
  const { data: meters } = useMeters();
  const { data: reservoirs } = useReservoirs();
  const groups = [...new Set([...(meters ?? []), ...(reservoirs ?? [])].map((x) => x.groupName).filter(Boolean))] as string[];

  const r = range(preset, from, to);
  const query = { from: r.from.toISOString(), to: r.to.toISOString(), bucket, group: group || undefined };
  const path = `/admin/reports/${kind}`;
  const { data, isLoading, error } = useQuery({
    queryKey: ['report', kind, preset, from, to, bucket, group],
    queryFn: () => api.get<ConsumptionReport | TableReport>(path, query),
  });

  const rows = data?.rows ?? [];
  const columns = rows.length ? Object.keys(rows[0]) : [];
  const chart = useMemo(() => {
    if (kind !== 'consumption') return [];
    const m = new Map<number, number>();
    for (const row of rows) {
      if (row.unidade !== 'm3') continue;
      const t = Date.parse(String(row.periodo));
      m.set(t, (m.get(t) ?? 0) + Number(row.consumo));
    }
    return [...m].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, v }));
  }, [rows, kind]);
  const totals = kind === 'consumption' ? ((data as ConsumptionReport | undefined)?.totals ?? []) : [];
  const waterTotal = totals.filter((t) => t.unit === 'm3').reduce((s, t) => s + t.total, 0);

  return (
    <>
      <PrintHeader />
      <PageHeader
        title="Relatórios"
        subtitle="Escolha o relatório e o período. O Excel e o PDF saem com a sua marca."
        actions={
          <>
            <button className="btn" onClick={() => window.print()}>
              <Printer size={15} /> Imprimir
            </button>
            <ExportButtons path={path} query={query} filename={`${FILE[kind]}-${new Date().toISOString().slice(0, 10)}`} disabled={!rows.length} />
          </>
        }
      />
      <div className="card mb-4 flex flex-wrap items-end gap-4 p-4 print:hidden">
        <div>
          <span className="label">Relatório</span>
          <Segmented
            value={kind}
            onChange={setKind}
            options={[
              { value: 'consumption', label: 'Consumo' },
              { value: 'reservoirs', label: 'Níveis de reservatórios' },
              { value: 'alerts', label: 'Alertas' },
            ]}
          />
        </div>
        <div>
          <span className="label">Período</span>
          <Segmented
            value={preset}
            onChange={setPreset}
            options={[
              { value: 'today', label: 'Hoje' },
              { value: '7d', label: '7 dias' },
              { value: '30d', label: '30 dias' },
              { value: 'month', label: 'Este mês' },
              { value: 'custom', label: 'Outro' },
            ]}
          />
        </div>
        {preset === 'custom' && (
          <>
            <label>
              <span className="label">De</span>
              <input type="date" className="input h-9" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label>
              <span className="label">Até</span>
              <input type="date" className="input h-9" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
          </>
        )}
        {kind !== 'alerts' && (
          <>
            <label>
              <span className="label">Agrupar por</span>
              <select className="input h-9" value={bucket} onChange={(e) => setBucket(e.target.value as Bucket)}>
                {BUCKETS.map((b) => (
                  <option key={b.value} value={b.value}>
                    {b.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="label">Grupo</span>
              <select className="input h-9" value={group} onChange={(e) => setGroup(e.target.value)}>
                <option value="">Todos</option>
                {groups.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>

      {error ? (
        <ErrorBox error={error} />
      ) : isLoading ? (
        <Spinner label="Gerando relatório…" />
      ) : !rows.length ? (
        <div className="card">
          <Empty icon={<FileBarChart size={28} />} title="Sem dados no período escolhido" />
        </div>
      ) : (
        <>
          {kind === 'consumption' && (
            <div className="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
              <Card className="xl:col-span-2" title={`Consumo de água no período · ${num(waterTotal, 1)} m³`}>
                <BarsChart data={chart} unit="m³" height={260} />
              </Card>
              <Card title="Maiores consumidores">
                <RankBars
                  items={[...totals]
                    .sort((a, b) => b.total - a.total)
                    .slice(0, 7)
                    .map((t) => ({ label: t.name, value: t.total, sub: t.code }))}
                  unit=""
                />
              </Card>
            </div>
          )}
          <Card title={`${rows.length} linhas · ${dateTime(r.from)} a ${dateTime(r.to)}`} bodyClass="p-0">
            <div className="scroll-thin max-h-[560px] overflow-auto print:max-h-none print:overflow-visible">
              <table className="table">
                <thead className="sticky top-0 bg-surface">
                  <tr>
                    {columns.map((c) => (
                      <th key={c}>{labels[c] ?? c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 1000).map((row, i) => (
                    <tr key={i}>
                      {columns.map((c) => {
                        const v = row[c];
                        return (
                          <td key={c} className={typeof v === 'number' ? 'tabular text-right' : ''}>
                            {c === 'periodo' ? dateTime(String(v)) : typeof v === 'number' ? num(v, 3) : (v ?? '—')}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > 1000 && <div className="border-t border-line px-5 py-2 text-xs text-ink-3">Mostrando 1.000 de {rows.length} linhas. Baixe o Excel para ver tudo.</div>}
          </Card>
        </>
      )}
    </>
  );
}

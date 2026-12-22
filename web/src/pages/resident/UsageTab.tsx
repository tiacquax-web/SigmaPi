import { keepPreviousData, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { BarsChart } from '../../components/charts';
import { Empty, ErrorBox, Segmented, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { num, unitText, utilityLabel } from '../../lib/format';
import { amount, rangeText, type ResidentCycle, type ResidentHistory, type ResidentUtility, shortRange, type Stay } from '../../lib/resident';
import { UTILITY_COLOR } from './parts';

/** Consumo dia a dia de um ciclo e o total dos últimos 12. */
export function UsageTab({ stay }: { stay: Stay }) {
  const [back, setBack] = useState(0);
  const [picked, setPicked] = useState<ResidentUtility | null>(null);
  const cycle = useQuery({ queryKey: ['morador', stay.id, 'ciclo', back], queryFn: () => api.get<ResidentCycle>(`/morador/${stay.id}/ciclo`, { ciclo: back }), placeholderData: keepPreviousData });
  const history = useQuery({ queryKey: ['morador', stay.id, 'historico'], queryFn: () => api.get<ResidentHistory[]>(`/morador/${stay.id}/historico`) });
  if (cycle.error) return <ErrorBox error={cycle.error} />;
  if (!cycle.data) return <Spinner />;
  const d = cycle.data;
  const u = d.utilities.find((x) => x.utility === picked) ?? d.utilities[0];
  if (!u) return <div className="card"><Empty title="A unidade ainda não tem medidor" /></div>;
  const past = history.data?.find((h) => h.utility === u.utility)?.cycles ?? [];
  const max = Math.max(...past.map((c) => c.consumption ?? 0)) || 1;
  return (
    <div className="space-y-4">
      {d.utilities.length > 1 && <Segmented value={u.utility} onChange={setPicked} options={d.utilities.map((x) => ({ value: x.utility, label: utilityLabel[x.utility] }))} />}
      <section className="card p-4">
        <div className="flex items-center justify-between gap-2">
          <button className="btn btn-ghost p-3" aria-label="Ciclo anterior" disabled={!d.hasOlder || cycle.isPlaceholderData} onClick={() => setBack(back + 1)}>
            <ChevronLeft size={18} />
          </button>
          <div className="text-center">
            <div className="text-xs text-ink-2">{back === 0 ? (stay.current ? 'Ciclo atual' : 'Seu último ciclo') : 'Ciclo'}</div>
            <div className="text-sm font-medium">{rangeText(d.cycle)}</div>
          </div>
          <button className="btn btn-ghost p-3" aria-label="Próximo ciclo" disabled={back === 0 || cycle.isPlaceholderData} onClick={() => setBack(back - 1)}>
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="my-3 text-center">
          <span className="text-3xl font-semibold tracking-tight">{num(u.consumption, 2)}</span> <span className="text-ink-2">{unitText(u.unit)}</span>
        </div>
        {u.days.some((x) => x.value > 0) ? (
          <>
            <BarsChart data={u.days.map((x) => ({ t: Date.parse(x.time), v: x.value, label: new Date(x.time).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' }) }))} unit={unitText(u.unit)} color={UTILITY_COLOR[u.utility]} height={210} digits={3} />
            <p className="mt-1 text-center text-xs text-ink-3">Consumo por dia. Toque em uma barra para ver o valor.</p>
          </>
        ) : (
          <p className="py-6 text-center text-sm text-ink-2">{u.consumption === null ? 'Não há leituras neste período.' : 'Sem consumo dia a dia neste período.'}</p>
        )}
        {u.swaps.length > 0 && <p className="mt-2 text-sm text-ink-2">O medidor foi trocado neste ciclo. O total já soma o antigo e o novo.</p>}
      </section>

      {past.length > 0 && (
        <section className="card p-4">
          <h2 className="mb-2 font-semibold">Seus últimos ciclos</h2>
          <ul>
            {[...past].reverse().map((c) => (
              <li key={c.back}>
                <button className={clsx('w-full rounded-[10px] px-2 py-2.5 text-left', c.back === back && 'bg-accent-soft')} aria-current={c.back === back} onClick={() => setBack(c.back)}>
                  <span className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                    <span>
                      {shortRange(c)}
                      {c.back === 0 && stay.current ? <span className="text-xs text-ink-3"> · em andamento</span> : c.partial && <span className="text-xs text-ink-3"> · parcial</span>}
                    </span>
                    <span className="tabular font-medium">{c.consumption === null ? <span className="font-normal text-ink-3">sem leitura</span> : amount(c.consumption, u.unit)}</span>
                  </span>
                  <span className="block h-1.5 rounded-full bg-surface-3">
                    <span className="block h-1.5 rounded-full" style={{ width: `${((c.consumption ?? 0) / max) * 100}%`, background: UTILITY_COLOR[u.utility] }} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

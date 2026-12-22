import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Camera, ChevronRight, CircleAlert, CircleCheck, Gauge, Target, TriangleAlert } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { Empty, ErrorBox, Field, Modal, SeverityBadge, Spinner, Tag, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { brl } from '../../lib/billing';
import { ago, date, num, unitText, utilityLabel } from '../../lib/format';
import { parseReadingValue } from '../../lib/manualReadings';
import { amount, goalView, rangeText, type ResidentHome, type ResidentSummary, type Stay, suggestedGoal } from '../../lib/resident';
import { UtilityIcon } from './parts';

export function HomeTab({ stay }: { stay: Stay }) {
  const { data, error } = useQuery({ queryKey: ['morador', stay.id, 'resumo'], queryFn: () => api.get<ResidentHome>(`/morador/${stay.id}/resumo`), refetchInterval: 5 * 60_000 });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Spinner />;
  return (
    <div className="space-y-4">
      {data.selfReading && (
        <Link to={`/autoleitura/${data.selfReading.token}`} className="card flex items-center gap-3 border-accent/40 bg-accent-soft p-4">
          <Camera size={22} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Envie a leitura do seu medidor</span>
            <span className="block text-sm text-ink-2">Até {date(data.selfReading.closesAt)}, com uma foto</span>
          </span>
          <ChevronRight size={18} className="shrink-0 text-ink-3" />
        </Link>
      )}
      {data.utilities.map((u) => (
        <UtilityCard key={u.utility} stay={stay} s={u} />
      ))}
      {!data.utilities.length && (
        <div className="card">
          <Empty icon={<Gauge size={28} />} title="A unidade ainda não tem medidor">
            Quando a administração ligar o medidor à sua unidade, o consumo aparece aqui.
          </Empty>
        </div>
      )}
      {data.alerts.length > 0 && (
        <section className="card p-4">
          <h2 className="mb-2 font-semibold">Avisos dos últimos 30 dias</h2>
          <ul className="divide-y divide-line">
            {data.alerts.map((a) => (
              <li key={a.id} className="py-2.5 text-sm">
                <div className="mb-1 flex items-center gap-2">
                  {a.status === 'resolved' ? <Tag tone="good">Encerrado</Tag> : <SeverityBadge severity={a.severity} />}
                  <span className="text-xs text-ink-3">{ago(a.triggeredAt)}</span>
                </div>
                {a.message}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function UtilityCard({ stay, s }: { stay: Stay; s: ResidentSummary }) {
  const [editing, setEditing] = useState(false);
  const unit = unitText(s.unit);
  const goal = goalView(s);
  const diff = s.forecast && s.previous ? (s.forecast.volume / s.previous - 1) * 100 : null;
  return (
    <section className="card p-4">
      <header className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <UtilityIcon utility={s.utility} /> {utilityLabel[s.utility]}
        </h2>
        <span className="text-xs text-ink-2">{rangeText(s.cycle)}</span>
      </header>

      <div className="mt-3 text-sm text-ink-2">Consumo neste ciclo</div>
      {s.consumption === null ? (
        <p className="mt-1 text-lg font-medium">Ainda sem leitura</p>
      ) : (
        <div className="mt-0.5 flex items-baseline gap-1.5">
          <span className="text-[34px] font-semibold leading-tight tracking-tight">{num(s.consumption, 2)}</span>
          <span className="text-ink-2">{unit}</span>
          {s.cost.current !== null && <span className="ml-auto text-sm text-ink-2">cerca de {brl(s.cost.current)}</span>}
        </div>
      )}
      <p className="text-xs text-ink-3">
        {s.lastReading ? `Última leitura ${ago(s.lastReading)}` : 'A leitura aparece aqui assim que chegar'}
        {s.from !== s.cycle.from && ` · desde ${date(s.from)}, quando você entrou`}
      </p>

      {s.forecast && (
        <div className="mt-4 rounded-[12px] bg-surface-2 p-3.5">
          <div className="text-sm text-ink-2">Previsão para o fim do ciclo</div>
          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
            <span className="text-2xl font-semibold tracking-tight">{s.cost.forecast !== null ? brl(s.cost.forecast) : amount(s.forecast.volume, s.unit)}</span>
            {s.cost.forecast !== null && <span className="text-sm text-ink-2">{amount(s.forecast.volume, s.unit)}</span>}
          </div>
          <p className="mt-1 text-xs text-ink-2">
            {s.forecast.basis === 'ritmo' ? 'Pelo ritmo deste ciclo.' : 'Pela média dos ciclos anteriores.'}
            {diff !== null && Math.abs(diff) >= 1 && ` ${num(Math.abs(diff), 0)}% ${diff > 0 ? 'a mais' : 'a menos'} que no ciclo anterior.`}
            {s.cost.forecast !== null && ' É uma estimativa: o valor certo sai no fechamento da conta.'}
          </p>
        </div>
      )}

      {goal ? (
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-sm">
            <span className="flex items-center gap-1.5 font-medium">
              <Target size={15} /> Meta de {amount(s.goal!.value, s.unit)}
            </span>
            {stay.current && (
              <button className="-my-2 px-2 py-2 text-sm font-medium underline underline-offset-4" onClick={() => setEditing(true)}>
                Mudar
              </button>
            )}
          </div>
          <div className="relative h-2.5 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuenow={Math.round(goal.used)} aria-valuemin={0} aria-valuemax={100} aria-label="Consumo em relação à meta">
            <div className="absolute inset-y-0 left-0 rounded-full bg-accent/25" style={{ width: `${goal.expected}%` }} />
            <div className={clsx('absolute inset-y-0 left-0 rounded-full', goal.status === 'over' ? 'bg-critical' : 'bg-accent')} style={{ width: `${goal.used}%` }} />
          </div>
          <p className="mt-1.5 flex items-center gap-1.5 text-sm">
            {goal.status === 'over' ? <CircleAlert size={15} className="shrink-0 text-critical" /> : goal.status === 'forecast' ? <TriangleAlert size={15} className="shrink-0 text-warning" /> : <CircleCheck size={15} className="shrink-0 text-good" />}
            {goal.text}
          </p>
        </div>
      ) : (
        stay.current && (
          <button className="btn mt-4 h-11 w-full justify-center" onClick={() => setEditing(true)}>
            <Target size={16} /> Criar meta de consumo
          </button>
        )
      )}
      {editing && <GoalForm stay={stay} s={s} onClose={() => setEditing(false)} />}
    </section>
  );
}

function GoalForm({ stay, s, onClose }: { stay: Stay; s: ResidentSummary; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const hint = suggestedGoal(s);
  const [text, setText] = useState(String(s.goal?.value ?? hint ?? '').replace('.', ','));
  const value = parseReadingValue(text);
  const save = useMutation({
    mutationFn: (v: number | null) => api.put(`/morador/${stay.id}/meta`, { utility: s.utility, value: v }),
    onSuccess: async (_r, v) => {
      await qc.invalidateQueries({ queryKey: ['morador', stay.id, 'resumo'] });
      toast(v === null ? 'Meta apagada' : 'Meta salva. Você recebe um aviso se o consumo passar dela.');
      onClose();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (value) save.mutate(value);
  };
  return (
    <Modal title={`Meta de ${utilityLabel[s.utility].toLowerCase()}`} open onClose={onClose}>
      <form onSubmit={submit}>
        <Field label={`Quanto quer gastar por ciclo (${unitText(s.unit)})`} hint={hint ? `Sugestão: ${amount(hint, s.unit)}, 10% abaixo do seu costume.` : undefined}>
          <input className="input h-12 text-lg" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        </Field>
        <div className="flex gap-2">
          {s.goal && (
            <button type="button" className="btn h-11 flex-1 justify-center" disabled={save.isPending} onClick={() => save.mutate(null)}>
              Apagar meta
            </button>
          )}
          <button className="btn btn-primary h-11 flex-1 justify-center" disabled={!value || save.isPending}>
            Salvar
          </button>
        </div>
      </form>
    </Modal>
  );
}

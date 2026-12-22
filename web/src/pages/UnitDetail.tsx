import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowLeft, ArrowLeftRight, Gauge, Mail, Pencil, Phone, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { BarsChart } from '../components/charts';
import { PatternCard } from '../components/PatternCard';
import { initialPeriod, PeriodPicker, PeriodState, resolvePeriod } from '../components/PeriodPicker';
import { ReplaceMeterModal, SwapNote } from '../components/ReplaceMeter';
import { Card, Empty, ErrorBox, PageHeader, Spinner, StatTile, Tag } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, num, periodStatusHelp, periodStatusLabel, utilityLabel } from '../lib/format';
import type { Meter, Unit, UnitConsumption } from '../lib/types';
import { UnitForm } from './CondoDetail';

const unitOf = (u: string) => (u === 'm3' ? 'm³' : u);
const BUCKET_LABEL: Record<string, string> = { '1 hour': 'por hora', '1 day': 'por dia', '1 week': 'por semana' };

export function UnitDetailPage() {
  const { id } = useParams();
  const { can, user } = useAuth();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [replacing, setReplacing] = useState<Meter | null>(null);
  const [period, setPeriod] = useState<PeriodState>(initialPeriod);
  const unit = useQuery({ queryKey: ['unit', id], queryFn: () => api.get<Unit>(`/admin/units/${id}`) });
  const billingDay = unit.data?.condominium?.billingDay ?? 1;
  const r = resolvePeriod(period, billingDay);
  const q = { from: r.from.toISOString(), to: r.to.toISOString() };
  const cons = useQuery({
    queryKey: ['unit-consumption', id, q.from.slice(0, 13), q.to.slice(0, 13)],
    queryFn: () => api.get<UnitConsumption>(`/admin/units/${id}/consumption`, q),
    enabled: !!unit.data,
  });

  if (unit.isLoading) return <Spinner />;
  if (unit.error || !unit.data) return <ErrorBox error={unit.error} />;
  const u = unit.data;
  const condoLink = user?.condominiumIds?.length === 1 ? '/' : `/condominios/${u.condominiumId}`;

  return (
    <>
      <Link to={condoLink} className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink">
        <ArrowLeft size={14} /> {u.condominium?.name ?? 'Condomínio'}
      </Link>
      <PageHeader
        title={`Unidade ${u.label}`}
        subtitle={[u.responsibleName, u.externalCode && `Código ${u.externalCode}`].filter(Boolean).join(' · ') || undefined}
        actions={
          can('admin') && (
            <button className="btn" onClick={() => setEditing(true)}>
              <Pencil size={15} /> Editar unidade
            </button>
          )
        }
      />
      <div className="mb-4">
        <PeriodPicker value={period} onChange={setPeriod} billingDay={billingDay} />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_300px]">
        <div className="space-y-4">
          {cons.error && <ErrorBox error={cons.error} />}
          {cons.isLoading ? (
            <Spinner />
          ) : !cons.data?.meters.length ? (
            <Card>
              <Empty icon={<Gauge size={28} />} title="Nenhum medidor vinculado a esta unidade" />
            </Card>
          ) : (
            cons.data.meters.map((m) => (
              <Card
                key={m.meterId}
                title={
                  <span>
                    {(utilityLabel as Record<string, string>)[m.utility] ?? m.utility} · medidor {m.code}
                  </span>
                }
                actions={
                  <span title={periodStatusHelp[m.status]} className={clsx('text-xs font-medium', m.status === 'ok' ? 'text-good' : 'text-warning')}>
                    {periodStatusLabel[m.status]}
                  </span>
                }
              >
                <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <StatTile label="Leitura inicial" value={num(m.initial?.value, 3)} unit={unitOf(m.unit)} hint={dateTime(m.initial?.time)} />
                  <StatTile label="Leitura final" value={num(m.final?.value, 3)} unit={unitOf(m.unit)} hint={dateTime(m.final?.time)} />
                  <StatTile
                    label="Consumo no período"
                    value={num(m.consumption, 3)}
                    unit={unitOf(m.unit)}
                    hint={m.unit === 'm3' && m.consumption !== null ? `${num(m.consumption * 1000, 0)} litros` : undefined}
                  />
                </div>
                <SwapNote swaps={m.replacements} unit={m.unit} />
                {m.status !== 'ok' && <div className="mb-4 rounded-lg bg-warning/10 px-3 py-2 text-sm text-ink-2">{periodStatusHelp[m.status]}</div>}
                <div className="mb-2 text-xs font-medium text-ink-2">Consumo {BUCKET_LABEL[cons.data!.period.bucket] ?? ''}</div>
                {m.series.length ? (
                  <BarsChart data={m.series.map((p) => ({ t: Date.parse(p.time), v: p.consumption }))} unit={unitOf(m.unit)} digits={3} height={220} />
                ) : (
                  <div className="py-8 text-center text-sm text-ink-3">Sem leituras no período.</div>
                )}
              </Card>
            ))
          )}
          {u.meters
            .filter((m) => m.deviceId)
            .map((m) => (
              <PatternCard key={`p-${m.id}`} deviceId={m.deviceId!} title={`Padrão de consumo · medidor ${m.code}`} />
            ))}
        </div>
        <div className="space-y-4">
          <Card title="Responsável">
            <div className="space-y-2.5 text-sm">
              <Line icon={<UserRound size={15} />}>{u.responsibleName ?? <span className="text-ink-3">Não informado</span>}</Line>
              <Line icon={<Mail size={15} />}>{u.email ?? <span className="text-ink-3">Sem e-mail</span>}</Line>
              <Line icon={<Phone size={15} />}>{u.phone ?? <span className="text-ink-3">Sem telefone</span>}</Line>
            </div>
            <div className="mt-4">{u.notifyAlerts ? <Tag tone="good">Recebe os avisos do medidor</Tag> : <Tag>Não recebe avisos</Tag>}</div>
          </Card>
          <Card title="Medidores">
            {u.meters.length ? (
              <div className="space-y-2">
                {u.meters.map((m) => (
                  <div key={m.id} className="flex items-center gap-1">
                  <button className="flex w-full min-w-0 items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2 text-left text-sm hover:bg-surface-3" onClick={() => m.deviceId && can('viewer') && !user?.condominiumId && navigate(`/dispositivos/${m.deviceId}`)}>
                    <span className="shrink-0 font-medium">{m.code}</span>
                    <span className="truncate text-xs text-ink-3">{m.name}</span>
                  </button>
                  {can('admin') && (
                    <button className="btn btn-ghost p-1.5" title="Trocar medidor" aria-label={`Trocar medidor ${m.code}`} onClick={() => setReplacing(m)}>
                      <ArrowLeftRight size={14} />
                    </button>
                  )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-sm text-ink-3">Nenhum.</div>
            )}
          </Card>
          {u.notes && (
            <Card title="Observações">
              <p className="whitespace-pre-wrap text-sm text-ink-2">{u.notes}</p>
            </Card>
          )}
        </div>
      </div>
      {replacing && <ReplaceMeterModal meter={replacing} onClose={() => setReplacing(null)} />}
      {editing && <UnitForm u={u} onClose={() => setEditing(false)} onDeleted={() => navigate(condoLink)} />}
    </>
  );
}

function Line({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="text-ink-3">{icon}</span>
      <span className="min-w-0 truncate">{children}</span>
    </div>
  );
}

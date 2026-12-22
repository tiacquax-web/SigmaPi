import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowLeft, Building2, FileSpreadsheet, FileText, Lock, LockOpen, Mail, Pencil, RefreshCw, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { api, fetchDocument } from '../../lib/api';
import { BillingCycleDetail, BillingLine, BillingLineMeter, brl, dayLabel, modalityLabel, refLabel, situationLabel, sourceLabel } from '../../lib/billing';
import { date, dateTime, num, utilityLabel } from '../../lib/format';
import type { CondoContact, Condominium } from '../../lib/types';
import { Card, ErrorBox, Field, Modal, Segmented, Spinner, StatTile, Tag, useToast } from '../ui';
import { CycleForm } from './CycleForm';
import { NumberInput } from './NumberInput';

type Dialog = 'edit' | 'close' | 'reopen' | 'average' | 'remove' | 'slips' | 'managers' | null;
const ACTION: Record<string, string> = { criado: 'Criado', alterado: 'Alterado', media: 'Média autorizada', consumo: 'Consumo', ajuste: 'Ajuste', fechado: 'Fechado', reaberto: 'Reaberto', enviado: 'Enviado' };

export function CycleView({ id, condo, admin, onBack }: { id: string; condo: Condominium; admin: boolean; onBack: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [lineId, setLineId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'pending' | 'warning'>('all');
  const key = ['billing-cycle', id];
  const { data: c, isLoading, error } = useQuery({ queryKey: key, queryFn: () => api.get<BillingCycleDetail>(`/admin/billing/cycles/${id}`), refetchInterval: (q) => (q.state.data?.sending ? 2000 : false) });

  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown; done: string }) => api.post<BillingCycleDetail>(`/admin/billing/cycles/${id}${path}`, body),
    onSuccess: (r, v) => {
      qc.setQueryData(key, r);
      void qc.invalidateQueries({ queryKey: ['billing-cycles', condo.id] });
      setDialog(null);
      toast(v.done);
    },
    onError: (e) => {
      // O cálculo pode ter mudado no servidor (ex.: leitura nova): mostra os valores atuais.
      void qc.invalidateQueries({ queryKey: key });
      toast((e as Error).message, 'error');
    },
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/admin/billing/cycles/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['billing-cycles', condo.id] });
      void qc.invalidateQueries({ queryKey: ['billing-setup', condo.id] });
      toast('Fechamento excluído');
      onBack();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  const back = (
    <button className="inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink" onClick={onBack}>
      <ArrowLeft size={14} /> Fechamentos
    </button>
  );
  if (isLoading) return <Spinner />;
  if (error || !c)
    return (
      <div className="space-y-3">
        {back}
        <ErrorBox error={error} />
      </div>
    );

  const open = c.status === 'aberto';
  const edit = admin && open;
  const T = c.totals;
  const cu = c.snapshot.settings?.chargedUnit ?? 'm³';
  const mu = c.snapshot.measuredUnit ?? 'm³';
  const pending = c.lines.filter((l) => l.pending);
  const warned = c.lines.filter((l) => l.warnings.length);
  const withAverage = c.lines.flatMap((l) => l.meters).filter((m) => m.consumption === null && m.suggested !== null).length;
  const charged = c.lines.filter((l) => !l.unit.common);
  const shown = filter === 'pending' ? pending : filter === 'warning' ? warned : c.lines;
  const line = c.lines.find((l) => l.id === lineId);
  const ended = Date.parse(c.to) <= Date.now();
  const get = (path: string, openTab = false) => fetchDocument(`/admin/billing/cycles/${id}/${path}`, { open: openTab }).catch((e) => toast((e as Error).message, 'error'));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {back}
          <h2 className="mt-1 flex items-center gap-2 text-lg font-semibold">
            {utilityLabel[c.utility]} · {refLabel(c.reference)} <Tag tone={open ? 'warning' : 'good'}>{open ? 'Aberto' : 'Fechado'}</Tag>
          </h2>
          <p className="text-sm text-ink-2">
            Leituras de {date(c.from)} a {date(new Date(Date.parse(c.to) - 1))}
            {c.dueDate && ` · vencimento ${dayLabel(c.dueDate)}`}
            {c.snapshot.settings && ` · ${modalityLabel[c.snapshot.settings.modality]}`}
            {c.snapshot.tariff && ` (${c.snapshot.tariff.name}, desde ${dayLabel(c.snapshot.tariff.validFrom)})`}
            {c.closedAt && ` · fechado em ${dateTime(c.closedAt)}${c.closedBy ? ` por ${c.closedBy}` : ''}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {edit && (
            <>
              <button className="btn" onClick={() => setDialog('edit')}>
                <Pencil size={15} /> Conta e período
              </button>
              <button className="btn" disabled={act.isPending} onClick={() => act.mutate({ path: '/recalculate', done: 'Recalculado com as leituras de agora' })}>
                <RefreshCw size={15} /> Recalcular
              </button>
              {c.revision === 0 && (
                <button className="btn" aria-label="Excluir fechamento" title="Excluir fechamento" onClick={() => setDialog('remove')}>
                  <Trash2 size={15} />
                </button>
              )}
              <button className="btn btn-primary" disabled={!!c.errors.length || !!pending.length || !ended} title={!ended ? 'O ciclo ainda não terminou' : undefined} onClick={() => setDialog('close')}>
                <Lock size={15} /> Fechar ciclo
              </button>
            </>
          )}
          {admin && !open && (
            <button className="btn" onClick={() => setDialog('reopen')}>
              <LockOpen size={15} /> Reabrir
            </button>
          )}
        </div>
      </div>

      {(c.errors.length > 0 || c.warnings.length > 0 || (open && pending.length > 0)) && (
        <Card>
          <ul className="space-y-2 text-sm">
            {c.errors.map((e) => (
              <li key={e} className="flex gap-2 text-critical">
                <TriangleAlert size={16} className="mt-0.5 shrink-0" /> {e}
              </li>
            ))}
            {open && pending.length > 0 && (
              <li className="flex flex-wrap items-center gap-2 text-warning">
                <TriangleAlert size={16} className="shrink-0" />
                {pending.length === 1 ? '1 unidade está sem leitura válida' : `${pending.length} unidades estão sem leitura válida`}. O ciclo só fecha depois de decidir o consumo.
                {edit && withAverage > 0 && (
                  <button className="btn h-8 px-2.5 text-xs" onClick={() => setDialog('average')}>
                    Usar a média
                  </button>
                )}
              </li>
            )}
            {c.warnings.map((w) => (
              <li key={w} className="flex gap-2 text-ink-2">
                <TriangleAlert size={16} className="mt-0.5 shrink-0 text-warning" /> {w}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Conta da concessionária" value={<span className="text-xl">{brl(T.billAmount)}</span>} hint={T.billVolume != null ? `${num(T.billVolume, 3)} ${cu}` : 'Consumo não informado'} />
        <StatTile label="Consumo das unidades" value={<span className="text-xl">{num(T.unitsVolume, 3)}</span>} unit={cu} hint={T.averagePrice != null ? `${T.averagePrice.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 4 })} por ${cu}` : `Valor: ${brl(T.consumptionAmount)}`} />
        <StatTile
          label="Diferença da conta"
          value={<span className="text-xl">{brl(T.difference)}</span>}
          tone={T.difference != null && T.difference < 0 ? 'warning' : undefined}
          hint={T.difference == null ? 'Informe o valor da conta' : T.differenceShared ? `${brl(T.differenceShared)} divididos entre as unidades` : 'Fica com o condomínio'}
        />
        <StatTile label="Total cobrado das unidades" value={<span className="text-xl">{brl(T.charged)}</span>} hint={[T.fees ? `taxas ${brl(T.fees)}` : '', T.adjustments ? `ajustes ${brl(T.adjustments)}` : ''].filter(Boolean).join(' · ') || `${charged.length} unidades`} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" onClick={() => get('planilha.xlsx')}>
          <FileSpreadsheet size={15} /> Planilha do cálculo
        </button>
        <button className="btn" onClick={() => get('filipetas.pdf')}>
          <FileText size={15} /> Todas as filipetas
        </button>
        <button className="btn" onClick={() => get('administradora')}>
          <Building2 size={15} /> Arquivo da administradora
        </button>
        {admin && !open && (
          <>
            <button className="btn btn-primary" disabled={c.sending} onClick={() => setDialog('slips')}>
              <Mail size={15} /> {c.sending ? 'Enviando filipetas…' : 'Enviar filipetas por e-mail'}
            </button>
            <button className="btn" onClick={() => setDialog('managers')}>
              <Mail size={15} /> Enviar aos responsáveis
            </button>
          </>
        )}
        {open && <span className="text-xs text-ink-3">Enquanto o ciclo está aberto, os arquivos saem marcados como prévia.</span>}
      </div>

      <Card
        title="Valor por unidade"
        bodyClass="overflow-x-auto p-0"
        actions={
          (pending.length > 0 || warned.length > 0) && (
            <Segmented
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: `Todas (${c.lines.length})` },
                { value: 'pending', label: `Sem leitura (${pending.length})` },
                { value: 'warning', label: `Com aviso (${warned.length})` },
              ]}
            />
          )
        }
      >
        <table className="table">
          <thead>
            <tr>
              <th>Unidade</th>
              <th className="text-right">Leitura inicial</th>
              <th className="text-right">Leitura final</th>
              <th className="text-right">Consumo</th>
              <th className="text-right">Valor do consumo</th>
              <th className="text-right">Diferença</th>
              <th className="text-right">Total</th>
              <th>Origem</th>
              {!open && <th>E-mail</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((l) => (
              <tr key={l.id} className="cursor-pointer" onClick={() => setLineId(l.id)}>
                <td>
                  <button className="text-left font-medium hover:underline" onClick={() => setLineId(l.id)}>
                    {l.unit.label}
                  </button>
                  {l.unit.responsibleName && <div className="text-xs text-ink-3">{l.unit.responsibleName}</div>}
                  {l.warnings.map((w) => (
                    <div key={w} className="max-w-[260px] text-xs text-warning">
                      {w}
                    </div>
                  ))}
                </td>
                <td className="tabular text-right">{l.meters.map((m) => <div key={m.meterId}>{num(m.initial, 3)}</div>)}</td>
                <td className="tabular text-right">{l.meters.map((m) => <div key={m.meterId}>{num(m.final, 3)}</div>)}</td>
                <td className="tabular whitespace-nowrap text-right font-medium">
                  {num(l.consumption, 3)} <span className="text-xs font-normal text-ink-3">{mu}</span>
                </td>
                <td className="tabular whitespace-nowrap text-right">{l.unit.common ? '—' : brl(l.amounts.consumption)}</td>
                <td className="tabular whitespace-nowrap text-right">{l.unit.common ? '—' : brl(l.amounts.difference)}</td>
                <td className="tabular whitespace-nowrap text-right font-semibold">{l.unit.common ? '—' : brl(l.total)}</td>
                <td className="text-xs">
                  {l.unit.common ? (
                    <span className="text-ink-3">Área comum</span>
                  ) : l.pending ? (
                    <span className="font-medium text-warning">{l.meters.filter((m) => m.consumption === null).map((m) => situationLabel[m.situation]).join('; ')}</span>
                  ) : (
                    [...new Set(l.meters.map((m) => sourceLabel[m.source]))].join(' e ') || 'Sem medidor'
                  )}
                </td>
                {!open && <td className="text-xs">{l.unit.common ? '' : <EmailStatus l={l} sending={!!c.sending} />}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {c.history.length > 0 && (
        <Card title="Registro de alterações">
          <ul className="space-y-2 text-sm">
            {[...c.history].reverse().map((h, i) => (
              <li key={i} className="flex flex-wrap gap-x-3">
                <span className="whitespace-nowrap text-ink-3">{dateTime(h.at)}</span>
                <span className="font-medium">{ACTION[h.action] ?? h.action}</span>
                <span className="min-w-0 text-ink-2">
                  {h.detail}
                  {h.by && ` · ${h.by}`}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {line && <LineModal key={line.id} c={c} l={line} edit={edit} busy={act.isPending} onAct={(path, body, done) => act.mutate({ path, body, done })} onSlip={() => get(`lines/${line.id}/filipeta.pdf`, true)} onClose={() => setLineId(null)} />}
      {dialog === 'edit' && <CycleForm condo={condo} cycle={c} onClose={() => setDialog(null)} onSaved={() => setDialog(null)} />}
      {dialog === 'close' && (
        <Confirm title="Fechar o ciclo" confirm="Fechar ciclo" busy={act.isPending} onClose={() => setDialog(null)} onConfirm={() => act.mutate({ path: '/close', body: { expectedTotal: T.charged }, done: 'Ciclo fechado' })}>
          <p>
            {charged.length} unidades, total de <strong>{brl(T.charged)}</strong>. Depois de fechado, os valores ficam travados e só mudam se o ciclo for reaberto.
          </p>
          {warned.length > 0 && <p className="mt-3 text-warning">{warned.length === 1 ? 'Há 1 unidade com aviso' : `Há ${warned.length} unidades com aviso`}. Confira antes de fechar.</p>}
        </Confirm>
      )}
      {dialog === 'reopen' && <ReasonDialog title="Reabrir o ciclo" text="Os valores voltam a ser calculados com as leituras e regras de agora. Filipetas já enviadas não são canceladas: depois de fechar de novo, envie outra vez." confirm="Reabrir" busy={act.isPending} onClose={() => setDialog(null)} onConfirm={(reason) => act.mutate({ path: '/reopen', body: { reason }, done: 'Ciclo reaberto' })} />}
      {dialog === 'average' && <ReasonDialog title="Usar a média" text={`Autoriza o consumo pela média para ${withAverage === 1 ? '1 medidor' : `${withAverage} medidores`} sem leitura válida. Quando a leitura voltar, a diferença é acertada no ciclo seguinte.`} confirm="Autorizar a média" busy={act.isPending} onClose={() => setDialog(null)} onConfirm={(reason) => act.mutate({ path: '/use-average', body: { reason }, done: 'Média autorizada' })} />}
      {dialog === 'remove' && (
        <Confirm title="Excluir fechamento" confirm="Excluir" danger busy={remove.isPending} onClose={() => setDialog(null)} onConfirm={() => remove.mutate()}>
          O fechamento de {refLabel(c.reference)} e os ajustes feitos nele serão apagados. As leituras dos medidores continuam.
        </Confirm>
      )}
      {dialog === 'slips' && <SlipsDialog c={c} onClose={() => setDialog(null)} onSent={() => void qc.invalidateQueries({ queryKey: key })} />}
      {dialog === 'managers' && <ManagersDialog c={c} condoId={condo.id} onClose={() => setDialog(null)} onSent={() => void qc.invalidateQueries({ queryKey: key })} />}
    </div>
  );
}

function EmailStatus({ l, sending }: { l: BillingLine; sending: boolean }) {
  if (l.emailStatus === 'sent')
    return (
      <span className="text-good" title={`${l.emailTo} em ${dateTime(l.emailAt)}`}>
        Enviado
      </span>
    );
  if (l.emailStatus === 'failed')
    return (
      <span className="text-critical" title={l.emailDetail ?? undefined}>
        Falhou
      </span>
    );
  if (l.emailStatus === 'sending') return sending ? <span className="text-ink-2">Enviando…</span> : <span className="text-warning">Interrompido, envie de novo</span>;
  return <span className="text-ink-3">Não enviado</span>;
}

function Confirm({ title, confirm, danger, busy, onClose, onConfirm, children }: { title: string; confirm: string; danger?: boolean; busy: boolean; onClose: () => void; onConfirm: () => void; children: React.ReactNode }) {
  return (
    <Modal
      title={title}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className={clsx('btn', danger ? 'btn-danger' : 'btn-primary')} disabled={busy} onClick={onConfirm}>
            {confirm}
          </button>
        </>
      }
    >
      <div className="text-sm text-ink-2">{children}</div>
    </Modal>
  );
}

function ReasonDialog({ title, text, confirm, busy, onClose, onConfirm }: { title: string; text: string; confirm: string; busy: boolean; onClose: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <Modal
      title={title}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={busy || reason.trim().length < 3} onClick={() => onConfirm(reason.trim())}>
            {confirm}
          </button>
        </>
      }
    >
      <p className="mb-4 text-sm text-ink-2">{text}</p>
      <Field label="Motivo" hint="Fica no registro com o seu nome.">
        <input className="input" autoFocus maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Modal>
  );
}

function LineModal({ c, l, edit, busy, onAct, onSlip, onClose }: { c: BillingCycleDetail; l: BillingLine; edit: boolean; busy: boolean; onAct: (path: string, body: unknown, done: string) => void; onSlip: () => void; onClose: () => void }) {
  const [amount, setAmount] = useState<number | null>(l.adjustment?.amount ?? null);
  const [why, setWhy] = useState(l.adjustment?.reason ?? '');
  const cu = c.snapshot.settings?.chargedUnit ?? 'm³';
  const mu = c.snapshot.measuredUnit ?? 'm³';
  const changed = (amount ?? 0) !== (l.adjustment?.amount ?? 0) || (!!amount && why !== (l.adjustment?.reason ?? ''));
  return (
    <Modal
      title={`${l.unit.label} · ${refLabel(c.reference)}`}
      open
      wide
      onClose={onClose}
      footer={
        !l.unit.common && (
          <button className="btn btn-primary" onClick={onSlip}>
            <FileText size={15} /> Ver filipeta
          </button>
        )
      }
    >
      <div className="space-y-4">
        {l.meters.map((m) => (
          <MeterBox key={m.meterId} m={m} unit={mu} override={l.overrides[m.meterId]} edit={edit} busy={busy} onSave={(body, done) => onAct(`/lines/${l.id}/consumption`, { meterId: m.meterId, ...body }, done)} />
        ))}
        {!l.unit.common && (
          <table className="w-full text-sm">
            <tbody>
              {l.amounts.breakdown.map((b, i) => (
                <tr key={i} className="border-b border-line">
                  <td className="py-1.5">{b.label}</td>
                  <td className="tabular py-1.5 text-right text-xs text-ink-3">{b.quantity !== null && b.unitPrice !== null && `${num(b.quantity, 3)} ${cu} × R$ ${num(b.unitPrice, 4)}`}</td>
                  <td className="tabular py-1.5 text-right">{brl(b.amount)}</td>
                </tr>
              ))}
              <tr>
                <td className="py-2 font-semibold">Total</td>
                <td />
                <td className="tabular py-2 text-right font-semibold">{brl(l.total)}</td>
              </tr>
            </tbody>
          </table>
        )}
        {edit && !l.unit.common && (
          <div className="rounded-lg bg-surface-2 p-3">
            <div className="mb-2 text-sm font-medium">Acréscimo ou desconto</div>
            <div className="flex flex-wrap gap-2">
              <NumberInput className="w-32" value={amount} onChange={setAmount} placeholder="-10,00" aria-label="Valor do ajuste em reais" />
              <input className="input min-w-[180px] flex-1" maxLength={80} placeholder="Motivo, impresso na filipeta" value={why} onChange={(e) => setWhy(e.target.value)} aria-label="Motivo do ajuste" />
              <button className="btn" disabled={busy || !changed || Number.isNaN(amount) || (!!amount && why.trim().length < 3)} onClick={() => onAct(`/lines/${l.id}/adjustment`, { amount: amount ?? 0, reason: why.trim() || undefined }, amount ? 'Ajuste salvo' : 'Ajuste removido')}>
                Salvar
              </button>
            </div>
            <p className="mt-1.5 text-xs text-ink-3">Use o sinal de menos para desconto. Em branco, remove o ajuste.</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

function MeterBox({ m, unit, override, edit, busy, onSave }: { m: BillingLineMeter; unit: string; override?: BillingLine['overrides'][string]; edit: boolean; busy: boolean; onSave: (body: { mode: 'media' | 'manual' | 'limpar'; value?: number; reason?: string }, done: string) => void }) {
  const [editing, setEditing] = useState(false);
  const average = m.suggested ?? m.expected;
  const [value, setValue] = useState<number | null>(override?.value ?? average);
  const [reason, setReason] = useState('');
  const useAverage = value === average && average !== null;
  return (
    <div className="rounded-lg border border-line p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">Medidor {m.code}</span>
        <span className={clsx('text-xs', m.consumption === null ? 'font-medium text-warning' : 'text-ink-2')}>{override ? sourceLabel[m.source] : situationLabel[m.situation]}</span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {[
          ['Leitura inicial', num(m.initial, 3), date(m.initialAt)],
          ['Leitura final', num(m.final, 3), m.finalAt ? date(m.finalAt) : override ? 'estimada' : '—'],
          ['Consumo', `${num(m.consumption, 3)} ${unit}`, average !== null ? `média ${num(average, 1)}` : 'sem histórico'],
        ].map(([k, v, s]) => (
          <div key={k}>
            <div className="text-xs text-ink-3">{k}</div>
            <div className="tabular font-medium">{v}</div>
            <div className="text-xs text-ink-3">{s}</div>
          </div>
        ))}
      </div>
      {m.replacements?.map((r) => (
        <p key={r.at} className="mt-2 text-xs text-ink-2">
          Medidor trocado em {date(r.at)}: {r.oldCode} saiu com {num(r.oldReading, 3)} e {r.newCode} entrou com {num(r.newReading, 3)}. O consumo soma os dois.
        </p>
      ))}
      {override && (
        <p className="mt-2 text-xs text-ink-2">
          Motivo: {override.reason}
          {override.by && ` · ${override.by}`}, {dateTime(override.at)}
        </p>
      )}
      {edit && !editing && (
        <div className="mt-3 flex gap-2">
          <button className="btn h-8 px-2.5 text-xs" onClick={() => setEditing(true)}>
            {m.consumption === null ? 'Decidir o consumo' : 'Alterar o consumo'}
          </button>
          {override && (
            <button className="btn h-8 px-2.5 text-xs" disabled={busy} onClick={() => onSave({ mode: 'limpar' }, 'Voltou a usar a leitura')}>
              Voltar para a leitura
            </button>
          )}
        </div>
      )}
      {edit && editing && (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap gap-2">
            <NumberInput className="w-32" value={value} onChange={setValue} aria-label={`Consumo do ciclo em ${unit}`} placeholder="Consumo" />
            <input className="input min-w-[180px] flex-1" autoFocus maxLength={300} placeholder="Motivo" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Motivo" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              className="btn btn-primary h-8 px-2.5 text-xs"
              disabled={busy || value === null || Number.isNaN(value) || value < 0 || reason.trim().length < 3}
              onClick={() => {
                onSave(useAverage ? { mode: 'media', reason: reason.trim() } : { mode: 'manual', value: value!, reason: reason.trim() }, useAverage ? 'Média autorizada' : 'Consumo salvo');
                setEditing(false);
              }}
            >
              {useAverage ? 'Autorizar a média' : 'Salvar consumo'}
            </button>
            <button className="btn h-8 px-2.5 text-xs" onClick={() => setEditing(false)}>
              Cancelar
            </button>
            {average !== null && !useAverage && (
              <button className="text-xs text-accent hover:underline" onClick={() => setValue(average)}>
                Usar a média ({num(average, 3)})
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function SlipsDialog({ c, onClose, onSent }: { c: BillingCycleDetail; onClose: () => void; onSent: () => void }) {
  const toast = useToast();
  const lines = c.lines.filter((l) => !l.unit.common);
  const sent = lines.filter((l) => l.emailStatus === 'sent').length;
  const [resend, setResend] = useState(false);
  const send = useMutation({
    mutationFn: () => api.post<{ queued: number; withoutEmail: number; alreadySent: number }>(`/admin/billing/cycles/${c.id}/send-slips`, { resend }),
    onSuccess: (r) => {
      toast([r.queued ? `Enviando ${r.queued} ${r.queued === 1 ? 'filipeta' : 'filipetas'}` : 'Nenhuma filipeta para enviar', r.withoutEmail ? `${r.withoutEmail} ${r.withoutEmail === 1 ? 'unidade' : 'unidades'} sem e-mail no cadastro` : ''].filter(Boolean).join('. '), r.queued ? 'good' : 'info');
      onSent();
      onClose();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  return (
    <Confirm title="Enviar filipetas por e-mail" confirm={send.isPending ? 'Enviando…' : 'Enviar'} busy={send.isPending || (sent === lines.length && !resend)} onClose={onClose} onConfirm={() => send.mutate()}>
      <p>Cada unidade recebe a própria filipeta em PDF no e-mail do cadastro. Unidades sem e-mail ficam de fora.</p>
      {sent > 0 && (
        <label className="mt-3 flex items-center gap-2 text-ink">
          <input type="checkbox" checked={resend} onChange={(e) => setResend(e.target.checked)} />
          Enviar de novo para as {sent} que já receberam
        </label>
      )}
    </Confirm>
  );
}

function ManagersDialog({ c, condoId, onClose, onSent }: { c: BillingCycleDetail; condoId: string; onClose: () => void; onSent: () => void }) {
  const toast = useToast();
  const contacts = useQuery({ queryKey: ['condo-contacts', condoId], queryFn: () => api.get<CondoContact[]>(`/admin/condominiums/${condoId}/contacts`) });
  const list = (contacts.data ?? []).filter((x) => x.email);
  const [picked, setPicked] = useState<string[] | null>(null);
  const ids = picked ?? list.filter((x) => x.role === 'administradora').map((x) => x.id);
  const send = useMutation({
    mutationFn: () => api.post<{ emails: { to: string; status: string }[] }>(`/admin/billing/cycles/${c.id}/send-managers`, { contactIds: ids }),
    onSuccess: (r) => {
      const ok = r.emails.filter((e) => e.status === 'sent').length;
      toast(`${ok} de ${r.emails.length} e-mails enviados`, ok === r.emails.length ? 'good' : 'error');
      onSent();
      onClose();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  return (
    <Confirm title="Enviar aos responsáveis" confirm={send.isPending ? 'Enviando…' : 'Enviar'} busy={send.isPending || !ids.length} onClose={onClose} onConfirm={() => send.mutate()}>
      <p className="mb-3">Vão anexos a planilha do cálculo, todas as filipetas e o arquivo da administradora.</p>
      {contacts.isLoading ? (
        <Spinner />
      ) : !list.length ? (
        <p className="text-warning">Nenhum responsável com e-mail. Cadastre na aba Responsáveis.</p>
      ) : (
        list.map((x) => (
          <label key={x.id} className="flex items-center gap-2 py-1 text-ink">
            <input type="checkbox" checked={ids.includes(x.id)} onChange={(e) => setPicked(e.target.checked ? [...ids, x.id] : ids.filter((i) => i !== x.id))} />
            {x.name} <span className="text-xs text-ink-3">{x.email}</span>
          </label>
        ))
      )}
    </Confirm>
  );
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2, Pencil, Plus, Power, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { dateTime, num } from '../lib/format';
import type { MetamConfig, MetamRule } from '../lib/types';
import { Card, Empty, Field, Modal, Spinner, Tag, Toggle, useToast } from './ui';

const SEVERITY: Record<string, string> = { informative: 'Informativo', not_urgent: 'Não urgente', severe: 'Grave', critical: 'Crítico' };
const COND: Record<string, string> = { lt: '<', le: '≤', gt: '>', ge: '≥', eq: '=', ne: '≠' };
const RES_TYPE: Record<string, string> = { danger: 'crítico', alert: 'baixo', maximum: 'alto', overflow: 'transbordo' };

export function useMetamConfig(deviceId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ['metam-config', deviceId],
    enabled: !!deviceId && enabled,
    queryFn: () => api.get<MetamConfig>(`/admin/metam/devices/${deviceId}/config`),
    staleTime: 30_000,
  });
}

/** Liga/desliga cada relé (bomba, válvula) do equipamento, com confirmação. */
export function RelaySwitches({ deviceId, config, compact }: { deviceId: string; config: MetamConfig; compact?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [renaming, setRenaming] = useState<{ channel: number; name: string } | null>(null);
  const set = useMutation({
    mutationFn: ({ channel, on }: { channel: number; on: boolean }) => api.put(`/admin/metam/devices/${deviceId}/relays/${channel}`, { on }),
    onSuccess: (_d, v) => {
      toast(`Comando enviado à Metam: relé ${v.channel} ${v.on ? 'ligado' : 'desligado'}. O equipamento confirma no próximo envio.`);
      void qc.invalidateQueries({ queryKey: ['metam-config'] });
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const rename = useMutation({
    mutationFn: () => api.put(`/admin/metam/devices/${deviceId}/relays/${renaming!.channel}/name`, { description: renaming!.name }),
    onSuccess: () => {
      toast('Nome do relé salvo na Metam');
      setRenaming(null);
      void qc.invalidateQueries({ queryKey: ['metam-config'] });
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  if (!config.relays.length) return <div className="text-xs text-ink-3">Este equipamento não informa relés.</div>;
  return (
    <>
      <div className={compact ? 'flex flex-wrap gap-2' : 'grid grid-cols-1 gap-2 sm:grid-cols-2'}>
        {config.relays.map((r) => {
          const label = r.name || `Relé ${r.channel}`;
          return (
            <div key={r.channel} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2">
              <Power size={16} className={r.on ? 'text-good' : 'text-ink-3'} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{label}</div>
                <div className="text-[11px] text-ink-3">{r.on ? 'Ligado' : 'Desligado'}</div>
              </div>
              {!compact && (
                <button className="btn btn-ghost p-1.5" title="Renomear" onClick={() => setRenaming({ channel: r.channel, name: r.name ?? '' })}>
                  <Pencil size={13} />
                </button>
              )}
              <Toggle
                checked={r.on}
                disabled={set.isPending}
                onChange={(on) => confirm(`${on ? 'Ligar' : 'Desligar'} "${label}" em ${config.locationName}? O comando vai direto para o equipamento.`) && set.mutate({ channel: r.channel, on })}
              />
            </div>
          );
        })}
      </div>
      {renaming && (
        <Modal
          title={`Nome do relé ${renaming.channel}`}
          open
          onClose={() => setRenaming(null)}
          footer={
            <>
              <button className="btn" onClick={() => setRenaming(null)}>
                Cancelar
              </button>
              <button className="btn btn-primary" disabled={!renaming.name.trim() || rename.isPending} onClick={() => rename.mutate()}>
                Salvar na Metam
              </button>
            </>
          }
        >
          <Field label="Nome" hint="Ex.: Bomba de recalque, Válvula de entrada.">
            <input className="input" value={renaming.name} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} />
          </Field>
        </Modal>
      )}
    </>
  );
}

/** Tudo o que dá para configurar na Metam a partir de um dispositivo dela. */
export function MetamPanel({ deviceId }: { deviceId: string }) {
  const { data, isLoading, error, refetch, isFetching } = useMetamConfig(deviceId);
  const [rule, setRule] = useState<MetamRule | null>(null);
  const [input, setInput] = useState<MetamConfig['inputs'][number] | null>(null);
  const [contact, setContact] = useState<Partial<MetamConfig['contacts'][number]> | null>(null);
  return (
    <Card
      className="mt-4"
      title="Configurar na Metam"
      actions={
        <button className="btn btn-ghost" onClick={() => void refetch()} disabled={isFetching}>
          <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} /> Reler da Metam
        </button>
      }
    >
      {isLoading ? (
        <Spinner label="Lendo a configuração na Metam (leva alguns segundos)" />
      ) : error || !data ? (
        <div className="text-sm text-critical">{(error as Error)?.message ?? 'Não foi possível ler a Metam'}</div>
      ) : (
        <div className="space-y-6">
          <p className="text-xs text-ink-2">
            {data.locationName} · equipamento {data.imei}. As mudanças abaixo são gravadas direto na Metam e registradas no histórico no fim desta seção.
          </p>

          <section>
            <h3 className="mb-2 text-sm font-semibold">Bomba e relés</h3>
            <RelaySwitches deviceId={deviceId} config={data} />
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold">Regras de alerta</h3>
            {!data.rules.length ? (
              <Empty title="Nenhuma regra de alerta para este equipamento" />
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Regra</th>
                    <th>Quando</th>
                    <th>Gravidade</th>
                    <th>Ativa</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.rules.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <div className="font-medium">{r.description}</div>
                        {r.reservoirType && <div className="text-[11px] text-ink-3">Faixa {RES_TYPE[r.reservoirType] ?? r.reservoirType} do reservatório</div>}
                      </td>
                      <td className="tabular text-sm">{ruleWhen(r, data)}</td>
                      <td>{SEVERITY[r.severity ?? ''] ?? r.severity}</td>
                      <td>{r.active ? <Tag tone="good">Sim</Tag> : <Tag tone="muted">Não</Tag>}</td>
                      <td className="text-right">
                        <button className="btn btn-ghost p-1.5" onClick={() => setRule(r)} title="Editar na Metam">
                          <Pencil size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold">Sensores (entradas)</h3>
            <table className="table">
              <thead>
                <tr>
                  <th>Entrada</th>
                  <th>Faixa do sensor</th>
                  <th>Altura do reservatório</th>
                  <th>Capacidade</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.inputs.map((i) => (
                  <tr key={i.id}>
                    <td>
                      {i.description ?? `Entrada ${i.channel}`} <span className="text-[11px] text-ink-3">canal {i.channel}</span>
                    </td>
                    <td className="tabular">
                      {num(i.minValue, 1)} a {num(i.maxValue, 1)} {i.unit}
                    </td>
                    <td className="tabular">{i.reservoirHeight !== null ? `${num(i.reservoirHeight, 2)} ${i.unit ?? ''}` : '—'}</td>
                    <td className="tabular">{i.capacityLiters !== null ? `${num(i.capacityLiters, 0)} L` : '—'}</td>
                    <td className="text-right">
                      <button className="btn btn-ghost p-1.5" onClick={() => setInput(i)} title="Editar na Metam">
                        <Pencil size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Contatos do cliente</h3>
              {data.clientId !== null && (
                <button className="btn btn-ghost" onClick={() => setContact({})}>
                  <Plus size={14} /> Novo contato
                </button>
              )}
            </div>
            {!data.contacts.length ? (
              <div className="text-xs text-ink-3">Nenhum contato cadastrado na Metam para este cliente.</div>
            ) : (
              <ul className="divide-y divide-line rounded-xl border border-line">
                {data.contacts.map((c) => (
                  <li key={c.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{c.name}</div>
                      <div className="text-xs text-ink-3">
                        {c.email} · {c.mobilePhone}
                      </div>
                    </div>
                    <button className="btn btn-ghost p-1.5" onClick={() => setContact(c)}>
                      <Pencil size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {data.supervisoryIds.map((sid) => (
            <PublicLinks key={sid} deviceId={deviceId} supervisoryId={sid} />
          ))}

          <section>
            <h3 className="mb-2 text-sm font-semibold">Histórico de alterações feitas pelo SigmaPi</h3>
            {!data.actionLog.length ? (
              <div className="text-xs text-ink-3">Nenhuma alteração ainda.</div>
            ) : (
              <ul className="space-y-1 text-xs text-ink-2">
                {data.actionLog.map((l, i) => (
                  <li key={i}>
                    <span className="tabular text-ink-3">{dateTime(l.at)}</span> · <span className="font-medium text-ink">{l.by}</span> · {l.action}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
      {rule && data && <RuleForm deviceId={deviceId} rule={rule} config={data} onClose={() => setRule(null)} />}
      {input && <InputForm deviceId={deviceId} input={input} onClose={() => setInput(null)} />}
      {contact && <ContactForm deviceId={deviceId} contact={contact} onClose={() => setContact(null)} />}
    </Card>
  );
}

function heightOf(config: MetamConfig, field: string) {
  const ch = Number(field.match(/(\d+)$/)?.[1]);
  return config.inputs.find((i) => i.channel === ch)?.reservoirHeight ?? null;
}

function ruleWhen(r: MetamRule, config: MetamConfig) {
  if (r.type === 'without_communication') return `${r.timeWithoutCommunication ?? '?'} min sem comunicar`;
  const c = r.conditions[0];
  if (!c) return r.type ?? '—';
  const input = config.inputs.find((i) => `input4a20_${i.channel}` === c.field);
  const h = heightOf(config, c.field);
  const pctText = h && c.value !== null ? ` (${num((c.value / h) * 100, 0)}%)` : '';
  return `${input?.description ?? c.field} ${COND[c.type] ?? c.type} ${num(c.value, 2)} ${input?.unit ?? ''}${pctText}`;
}

const useSave = (msg: string, onClose: () => void) => {
  const qc = useQueryClient();
  const toast = useToast();
  return {
    onSuccess: () => {
      toast(msg);
      void qc.invalidateQueries({ queryKey: ['metam-config'] });
      onClose();
    },
    onError: (e: unknown) => toast((e as Error).message, 'error'),
  };
};

function RuleForm({ deviceId, rule, config, onClose }: { deviceId: string; rule: MetamRule; config: MetamConfig; onClose: () => void }) {
  const c = rule.conditions[0];
  const h = c ? heightOf(config, c.field) : null;
  const [f, setF] = useState({
    description: rule.description,
    severity: rule.severity ?? 'critical',
    active: rule.active,
    pct: c?.value !== null && c?.value !== undefined && h ? String(Math.round((c.value / h) * 1000) / 10) : '',
    value: c?.value !== null && c?.value !== undefined ? String(c.value) : '',
    minutes: String(rule.timeWithoutCommunication ?? ''),
    tolerance: String(rule.toleranceSeconds ?? 0),
    notifyVia: rule.notifyVia ?? 'push',
    users: new Set(rule.notifiedUserIds),
  });
  const n = (v: string) => Number(v.replace(',', '.'));
  const save = useMutation({
    mutationFn: () =>
      api.put(`/admin/metam/devices/${deviceId}/rules/${rule.id}`, {
        description: f.description,
        severity: f.severity,
        active: f.active,
        toleranceSeconds: n(f.tolerance) || 0,
        notifyVia: f.notifyVia,
        notifiedUserIds: [...f.users],
        ...(c && f.value !== '' ? { value: h && f.pct !== '' ? Math.round((n(f.pct) / 100) * h * 10000) / 10000 : n(f.value) } : {}),
        ...(rule.type === 'without_communication' && f.minutes ? { timeWithoutCommunication: n(f.minutes) } : {}),
      }),
    ...useSave('Regra salva na Metam', onClose),
  });
  const input = c ? config.inputs.find((i) => `input4a20_${i.channel}` === c.field) : null;
  return (
    <Modal
      title="Regra de alerta na Metam"
      open
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={save.isPending || !f.description} onClick={() => save.mutate()}>
            Salvar na Metam
          </button>
        </>
      }
    >
      <Field label="Nome">
        <input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      </Field>
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
        {c && h ? (
          <Field label={`Dispara quando ${COND[c.type] ?? c.type} (% do reservatório)`} hint={`${input?.description ?? c.field}: ${f.pct ? num((n(f.pct) / 100) * h, 2) : '—'} ${input?.unit ?? ''}`}>
            <input className="input" value={f.pct} onChange={(e) => setF({ ...f, pct: e.target.value })} />
          </Field>
        ) : c ? (
          <Field label={`Dispara quando ${COND[c.type] ?? c.type} (${input?.unit ?? 'valor'})`}>
            <input className="input" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} />
          </Field>
        ) : null}
        {rule.type === 'without_communication' && (
          <Field label="Minutos sem comunicar">
            <input className="input" value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })} />
          </Field>
        )}
        <Field label="Gravidade">
          <select className="input" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>
            {Object.entries(SEVERITY).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Espera antes de avisar (s)">
          <input className="input" value={f.tolerance} onChange={(e) => setF({ ...f, tolerance: e.target.value })} />
        </Field>
        <Field label="Avisar por">
          <select className="input" value={f.notifyVia} onChange={(e) => setF({ ...f, notifyVia: e.target.value })}>
            <option value="push">Notificação no celular</option>
            <option value="dashboard">Só no painel da Metam</option>
          </select>
        </Field>
        <Field label="Ativa">
          <div className="pt-1.5">
            <Toggle checked={f.active} onChange={(v) => setF({ ...f, active: v })} />
          </div>
        </Field>
      </div>
      <Field label="Quem a Metam avisa">
        <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-line p-2">
          {config.users.map((u) => (
            <label key={u.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={f.users.has(u.id)}
                onChange={(e) => {
                  const s = new Set(f.users);
                  if (e.target.checked) s.add(u.id);
                  else s.delete(u.id);
                  setF({ ...f, users: s });
                }}
              />
              {u.name} <span className="text-xs text-ink-3">{u.email}</span>
            </label>
          ))}
          {rule.notifiedUserIds
            .filter((id) => !config.users.some((u) => u.id === id))
            .map((id) => (
              <div key={id} className="text-xs text-ink-3">
                Usuário {id} (de outro nível da Metam, mantido)
              </div>
            ))}
        </div>
      </Field>
    </Modal>
  );
}

function InputForm({ deviceId, input, onClose }: { deviceId: string; input: MetamConfig['inputs'][number]; onClose: () => void }) {
  const s = (v: number | null) => (v === null ? '' : String(v));
  const [f, setF] = useState({ description: input.description ?? '', minValue: s(input.minValue), maxValue: s(input.maxValue), reservoirHeight: s(input.reservoirHeight), capacityLiters: s(input.capacityLiters) });
  const n = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')));
  const save = useMutation({
    mutationFn: () =>
      api.put(`/admin/metam/devices/${deviceId}/inputs/${input.id}`, {
        description: f.description,
        minValue: n(f.minValue) ?? undefined,
        maxValue: n(f.maxValue) ?? undefined,
        reservoirHeight: n(f.reservoirHeight),
        capacityLiters: n(f.capacityLiters),
      }),
    ...useSave('Sensor salvo na Metam', onClose),
  });
  return (
    <Modal
      title={`Sensor do canal ${input.channel}`}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
            Salvar na Metam
          </button>
        </>
      }
    >
      <Field label="Nome">
        <input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-x-4">
        <Field label={`Faixa do sensor: mínimo (${input.unit ?? ''})`} hint="Valor quando o sinal está em 4 mA.">
          <input className="input" value={f.minValue} onChange={(e) => setF({ ...f, minValue: e.target.value })} />
        </Field>
        <Field label={`Faixa do sensor: máximo (${input.unit ?? ''})`} hint="Valor quando o sinal está em 20 mA.">
          <input className="input" value={f.maxValue} onChange={(e) => setF({ ...f, maxValue: e.target.value })} />
        </Field>
        <Field label={`Altura do reservatório (${input.unit ?? ''})`}>
          <input className="input" value={f.reservoirHeight} onChange={(e) => setF({ ...f, reservoirHeight: e.target.value })} />
        </Field>
        <Field label="Capacidade (litros)">
          <input className="input" value={f.capacityLiters} onChange={(e) => setF({ ...f, capacityLiters: e.target.value })} />
        </Field>
      </div>
      <p className="text-xs text-serious">Mudar a faixa do sensor muda todas as leituras dele daqui para frente. Use só se o sensor foi trocado ou recalibrado.</p>
    </Modal>
  );
}

function ContactForm({ deviceId, contact, onClose }: { deviceId: string; contact: Partial<MetamConfig['contacts'][number]>; onClose: () => void }) {
  const [f, setF] = useState({ name: contact.name ?? '', email: contact.email ?? '', mobilePhone: contact.mobilePhone ?? '', phone: contact.phone ?? '' });
  const save = useMutation({
    mutationFn: () => (contact.id ? api.put(`/admin/metam/devices/${deviceId}/contacts/${contact.id}`, f) : api.post(`/admin/metam/devices/${deviceId}/contacts`, f)),
    ...useSave('Contato salvo na Metam', onClose),
  });
  const del = useMutation({ mutationFn: () => api.del(`/admin/metam/devices/${deviceId}/contacts/${contact.id}`), ...useSave('Contato excluído na Metam', onClose) });
  return (
    <Modal
      title={contact.id ? 'Contato na Metam' : 'Novo contato na Metam'}
      open
      onClose={onClose}
      footer={
        <>
          {contact.id && (
            <button className="btn btn-danger mr-auto" onClick={() => confirm('Excluir este contato na Metam?') && del.mutate()}>
              <Trash2 size={14} /> Excluir
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!f.name || !f.email || !f.mobilePhone || save.isPending} onClick={() => save.mutate()}>
            Salvar na Metam
          </button>
        </>
      }
    >
      <Field label="Nome">
        <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-x-4">
        <Field label="E-mail">
          <input className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </Field>
        <Field label="Celular">
          <input className="input" value={f.mobilePhone} onChange={(e) => setF({ ...f, mobilePhone: e.target.value })} placeholder="11999998888" />
        </Field>
        <Field label="Telefone (opcional)">
          <input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

interface MetamLink {
  id: number;
  description?: string;
  code?: string;
  url?: string;
  link?: string;
  expire_date?: string | null;
  enable_change_relay?: boolean;
}

function PublicLinks({ deviceId, supervisoryId }: { deviceId: string; supervisoryId: number }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({ queryKey: ['metam-links', supervisoryId], queryFn: () => api.get<MetamLink[]>(`/admin/metam/devices/${deviceId}/supervisories/${supervisoryId}/links`) });
  const [form, setForm] = useState<{ description: string; expireDate: string; enableChangeRelay: boolean; pin: string } | null>(null);
  const done = (msg: string) => () => {
    toast(msg);
    setForm(null);
    void qc.invalidateQueries({ queryKey: ['metam-links', supervisoryId] });
  };
  const create = useMutation({
    mutationFn: () => api.post(`/admin/metam/devices/${deviceId}/supervisories/${supervisoryId}/links`, { ...form!, expireDate: form!.expireDate || null, pin: form!.pin || null }),
    onSuccess: done('Link público criado na Metam'),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const del = useMutation({ mutationFn: (id: number) => api.del(`/admin/metam/devices/${deviceId}/links/${id}`), onSuccess: done('Link excluído'), onError: (e) => toast((e as Error).message, 'error') });
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold">Links públicos do supervisório</h3>
        <button className="btn btn-ghost" onClick={() => setForm({ description: '', expireDate: '', enableChangeRelay: false, pin: '' })}>
          <Link2 size={14} /> Novo link
        </button>
      </div>
      {!data?.length ? (
        <div className="text-xs text-ink-3">Nenhum link público. Um link deixa síndico ou cliente ver o supervisório da Metam sem login.</div>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line text-sm">
          {data.map((l) => (
            <li key={l.id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="font-medium">{l.description ?? `Link ${l.id}`}</div>
                <div className="truncate text-xs text-ink-3">
                  {l.url ?? l.link ?? l.code} {l.expire_date ? `· vence ${l.expire_date}` : ''} {l.enable_change_relay ? '· pode mexer nos relés' : ''}
                </div>
              </div>
              <button className="btn btn-ghost p-1.5" onClick={() => confirm('Excluir este link?') && del.mutate(l.id)}>
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {form && (
        <Modal
          title="Novo link público"
          open
          onClose={() => setForm(null)}
          footer={
            <>
              <button className="btn" onClick={() => setForm(null)}>
                Cancelar
              </button>
              <button className="btn btn-primary" disabled={!form.description || create.isPending} onClick={() => create.mutate()}>
                Criar na Metam
              </button>
            </>
          }
        >
          <Field label="Descrição">
            <input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Síndico Porto Mare" />
          </Field>
          <div className="grid grid-cols-2 gap-x-4">
            <Field label="Vence em (opcional)">
              <input className="input" type="date" value={form.expireDate} onChange={(e) => setForm({ ...form, expireDate: e.target.value })} />
            </Field>
            <Field label="PIN (opcional, 4 a 10)">
              <input className="input" value={form.pin} onChange={(e) => setForm({ ...form, pin: e.target.value })} />
            </Field>
            <Field label="Pode ligar e desligar relés">
              <Toggle checked={form.enableChangeRelay} onChange={(v) => setForm({ ...form, enableChangeRelay: v })} />
            </Field>
          </div>
        </Modal>
      )}
    </section>
  );
}

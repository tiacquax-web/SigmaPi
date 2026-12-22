import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Download, Link2, LogOut, MessageCircle, UserPlus, Users } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { api } from '../lib/api';
import { ago, date, inputDate } from '../lib/format';
import { type CondoResident, type CondoResidents, lastDay } from '../lib/resident';
import type { Condominium } from '../lib/types';
import { whatsappNumber } from './SelfReadingModal';
import { Card, Empty, ErrorBox, Field, Modal, Spinner, Tag, useToast } from './ui';

type Unit = CondoResidents['units'][number];
/** Convite pronto para entregar. O link só aparece uma vez: depois é preciso gerar outro. */
interface Invite {
  unit: Unit;
  name: string | null;
  phone: string | null;
  url: string;
  /** Situação do e-mail: sent, failed, skipped ou nulo (não pediu). */
  email: string | null;
}

const STATUS: Record<CondoResident['status'], { label: string; tone?: 'good' | 'accent' | 'warning' }> = {
  active: { label: 'Com acesso', tone: 'good' },
  invited: { label: 'Convite enviado', tone: 'accent' },
  expired: { label: 'Convite vencido', tone: 'warning' },
  ended: { label: 'Saiu' },
};

/** Aba "Moradores": quem tem acesso à área do morador de cada unidade. */
export function ResidentsTab({ condo }: { condo: Condominium }) {
  const key = ['condo-residents', condo.id];
  const qc = useQueryClient();
  const toast = useToast();
  const { data, error } = useQuery({ queryKey: key, queryFn: () => api.get<CondoResidents>(`/admin/residents/condominiums/${condo.id}`) });
  const [inviting, setInviting] = useState<Unit | null>(null);
  const [ending, setEnding] = useState<{ unit: Unit; r: CondoResident } | null>(null);
  const [all, setAll] = useState(false);
  const [ready, setReady] = useState<Invite[] | null>(null);
  const [past, setPast] = useState(false);
  const done = () => void qc.invalidateQueries({ queryKey: key });
  const renew = useMutation({
    mutationFn: ({ r }: { unit: Unit; r: CondoResident }) => api.post<{ url: string; email: string | null }>(`/admin/residents/${r.id}/link`, {}),
    onSuccess: (x, { unit, r }) => {
      setReady([{ unit, name: r.name, phone: r.phone ?? unit.phone, ...x }]);
      done();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Spinner />;
  const current = (u: Unit) => u.residents.filter((r) => r.status !== 'ended');
  const active = data.units.filter((u) => u.residents.some((r) => r.status === 'active')).length;
  const without = data.units.filter((u) => !u.residents.some((r) => r.status === 'active' || r.status === 'invited'));
  const hasPast = data.units.some((u) => u.residents.some((r) => r.status === 'ended'));

  return (
    <>
      <Card
        title={`${active} de ${data.units.length} unidades com acesso`}
        bodyClass=""
        actions={
          <div className="flex flex-wrap justify-end gap-2">
            {hasPast && (
              <button className="btn btn-ghost" onClick={() => setPast(!past)}>
                {past ? 'Esconder anteriores' : 'Ver anteriores'}
              </button>
            )}
            <button className="btn btn-primary" disabled={!without.length} onClick={() => setAll(true)}>
              <Users size={15} /> Convidar todos
            </button>
          </div>
        }
      >
        <p className="border-b border-line px-5 py-3 text-sm text-ink-2">O morador acompanha pelo celular o consumo, a previsão da conta, os demonstrativos e as fotos da leitura, só da unidade dele e só do período em que mora nela.</p>
        {!data.units.length ? (
          <Empty title="Nenhuma unidade cadastrada">Cadastre as unidades para convidar os moradores.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {data.units.map((u) => {
              const shown = past ? u.residents : current(u);
              return (
                <li key={u.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-5 py-3 text-sm">
                  <div className="w-full pt-1.5 font-medium sm:w-36">{u.label}</div>
                  <div className="min-w-0 flex-1 space-y-2">
                    {!shown.length && <div className="pt-1.5 text-ink-3">{u.responsibleName ? `${u.responsibleName}, sem acesso` : 'Sem morador'}</div>}
                    {shown.map((r) => (
                      <div key={r.id} className="flex flex-wrap items-center gap-2">
                        <div className="min-w-0 flex-1 basis-56">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{r.name ?? 'Sem nome'}</span>
                            <Tag tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Tag>
                          </div>
                          <div className="truncate text-xs text-ink-2">
                            {[r.email, `desde ${date(r.startsAt)}`, r.endsAt && `até ${lastDay(r.endsAt)}`, r.status === 'active' && (r.lastLoginAt ? `entrou ${ago(r.lastLoginAt)}` : null)].filter(Boolean).join(' · ')}
                          </div>
                        </div>
                        {(r.status === 'invited' || r.status === 'expired') && (
                          <button className="btn" disabled={renew.isPending} onClick={() => renew.mutate({ unit: u, r })} title="Gera um link novo. O anterior para de funcionar.">
                            <Link2 size={15} /> Novo link
                          </button>
                        )}
                        {r.status !== 'ended' && (
                          <button className="btn btn-ghost" onClick={() => setEnding({ unit: u, r })}>
                            <LogOut size={15} /> {r.status === 'active' ? 'Mudou-se' : 'Cancelar'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <button className="btn" onClick={() => setInviting(u)}>
                    <UserPlus size={15} /> Convidar
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {inviting && (
        <InviteForm
          unit={inviting}
          data={data}
          onClose={() => setInviting(null)}
          onDone={(i) => {
            setInviting(null);
            setReady([i]);
            done();
          }}
        />
      )}
      {all && (
        <InviteAllForm
          condoId={condo.id}
          data={data}
          without={without}
          onClose={() => setAll(false)}
          onDone={(list) => {
            setAll(false);
            setReady(list);
            done();
          }}
        />
      )}
      {ending && <EndForm {...ending} onClose={() => setEnding(null)} onDone={done} />}
      {ready && <ReadyInvites condoName={condo.name} invites={ready} onClose={() => setReady(null)} />}
    </>
  );
}

const sinceHint = 'Dia em que a pessoa passou a morar na unidade. Ela não vê nada de antes.';

function SendToggle({ data, checked, onChange, label }: { data: CondoResidents; checked: boolean; onChange: (v: boolean) => void; label: string }) {
  if (!data.emailConfigured) return <p className="mb-4 text-sm text-ink-2">O envio de e-mail ainda não está ligado: o link aparece aqui para você copiar.</p>;
  return (
    <label className="mb-4 flex items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
}

function InviteForm({ unit, data, onClose, onDone }: { unit: Unit; data: CondoResidents; onClose: () => void; onDone: (i: Invite) => void }) {
  const living = unit.residents.filter((r) => r.status === 'active' && !r.endsAt);
  const fresh = !unit.residents.some((r) => r.status === 'active' || r.status === 'ended');
  // Troca de morador: o cadastro da unidade ainda é o da pessoa anterior.
  const [f, setF] = useState({ name: fresh ? (unit.responsibleName ?? '') : '', email: fresh ? (unit.email ?? '') : '', phone: fresh ? (unit.phone ?? '') : '', since: living.length || !fresh ? '' : inputDate(new Date(data.defaultSince)) });
  const [replaceCurrent, setReplace] = useState(false);
  const [send, setSend] = useState(data.emailConfigured);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => api.post<{ url: string; email: string | null }>(`/admin/residents/units/${unit.id}/invite`, { ...f, replaceCurrent, send: send && data.emailConfigured && !!f.email }),
    onSuccess: (r) => onDone({ unit, name: f.name || null, phone: f.phone || null, ...r }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <Modal title={`Convidar morador · ${unit.label}`} open onClose={onClose}>
      <form onSubmit={submit}>
        {living.length > 0 && (
          <fieldset className="mb-4 space-y-2 rounded-[10px] border border-line p-3 text-sm">
            <legend className="px-1 text-xs text-ink-2">Já tem acesso: {living.map((r) => r.name ?? r.email).join(', ')}</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="replace" checked={!replaceCurrent} onChange={() => setReplace(false)} /> Mora junto: os dois veem a unidade
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="replace" checked={replaceCurrent} onChange={() => setReplace(true)} /> Novo morador: encerra o acesso anterior nesta data
            </label>
          </fieldset>
        )}
        <Field label="Nome">
          <input className="input" value={f.name} onChange={set('name')} maxLength={150} />
        </Field>
        <Field label="E-mail" hint="Se ficar vazio, a pessoa informa ao abrir o convite.">
          <input className="input" type="email" value={f.email} onChange={set('email')} />
        </Field>
        <Field label="Telefone">
          <input className="input" value={f.phone} onChange={set('phone')} maxLength={30} />
        </Field>
        <Field label="Mora na unidade desde" hint={sinceHint}>
          <input className="input w-auto" type="date" max={inputDate(new Date())} value={f.since} onChange={set('since')} required={replaceCurrent || !fresh || living.length > 0} />
        </Field>
        <SendToggle data={data} checked={send} onChange={setSend} label="Enviar o convite por e-mail" />
        {save.error && (
          <div className="mb-4">
            <ErrorBox error={save.error} />
          </div>
        )}
        <div className="flex justify-end">
          <button className="btn btn-primary" disabled={save.isPending}>
            {save.isPending ? 'Criando…' : 'Criar convite'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function InviteAllForm({ condoId, data, without, onClose, onDone }: { condoId: string; data: CondoResidents; without: Unit[]; onClose: () => void; onDone: (list: Invite[]) => void }) {
  const toast = useToast();
  const [since, setSince] = useState(inputDate(new Date(data.defaultSince)));
  const [send, setSend] = useState(data.emailConfigured);
  const emails = without.filter((u) => u.email).length;
  const save = useMutation({
    mutationFn: () => api.post<{ invites: { unitId: string; url?: string; email?: string | null; error?: string }[] }>(`/admin/residents/condominiums/${condoId}/invite-all`, { since, send: send && data.emailConfigured }),
    onSuccess: ({ invites }) => {
      const units = new Map(data.units.map((u) => [u.id, u]));
      const failed = invites.filter((i) => i.error);
      if (failed.length) toast(`${failed.length} ${failed.length === 1 ? 'unidade ficou' : 'unidades ficaram'} sem convite. ${units.get(failed[0].unitId)?.label}: ${failed[0].error}`, 'error');
      onDone(invites.filter((i) => i.url).map((i) => ({ unit: units.get(i.unitId)!, name: units.get(i.unitId)!.responsibleName, phone: units.get(i.unitId)!.phone, url: i.url!, email: i.email ?? null })));
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  return (
    <Modal title="Convidar todos" open onClose={onClose}>
      <p className="mb-4 text-sm text-ink-2">
        Cria um convite para {without.length === 1 ? 'a unidade' : `as ${without.length} unidades`} sem acesso, com o nome e o contato do responsável cadastrado.
      </p>
      <Field label="Mostrar o consumo a partir de" hint="Quem entrou depois disso na unidade precisa ser convidado separadamente, com a data certa, para não ver o consumo do morador anterior.">
        <input className="input w-auto" type="date" max={inputDate(new Date())} value={since} onChange={(e) => setSince(e.target.value)} />
      </Field>
      <SendToggle data={data} checked={send} onChange={setSend} label={`Enviar por e-mail (${emails} de ${without.length} têm e-mail)`} />
      <div className="flex justify-end">
        <button className="btn btn-primary" disabled={!since || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Criando…' : 'Criar convites'}
        </button>
      </div>
    </Modal>
  );
}

function EndForm({ unit, r, onClose, onDone }: { unit: Unit; r: CondoResident; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [day, setDay] = useState(inputDate(new Date()));
  const pending = r.status !== 'active';
  const save = useMutation({
    mutationFn: () => api.post(`/admin/residents/${r.id}/end`, { lastDay: day }),
    onSuccess: () => {
      toast(pending ? 'Convite cancelado' : 'Acesso encerrado');
      onDone();
      onClose();
    },
  });
  return (
    <Modal title={pending ? 'Cancelar convite' : `Encerrar o acesso · ${unit.label}`} open onClose={onClose}>
      {pending ? (
        <p className="mb-4 text-sm">O link enviado para {r.name ?? r.email ?? unit.label} para de funcionar.</p>
      ) : (
        <>
          <p className="mb-4 text-sm text-ink-2">{r.name} continua vendo o período em que morou na unidade, e nada do que vier depois.</p>
          <Field label="Último dia na unidade">
            <input className="input w-auto" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          </Field>
        </>
      )}
      {save.error && (
        <div className="mb-4">
          <ErrorBox error={save.error} />
        </div>
      )}
      <div className="flex justify-end">
        <button className="btn btn-primary" disabled={!day || save.isPending} onClick={() => save.mutate()}>
          {pending ? 'Cancelar convite' : 'Encerrar acesso'}
        </button>
      </div>
    </Modal>
  );
}

/** Links prontos para entregar aos moradores. */
function ReadyInvites({ condoName, invites, onClose }: { condoName: string; invites: Invite[]; onClose: () => void }) {
  const toast = useToast();
  const text = (i: Invite) => `Olá${i.name ? `, ${i.name.split(' ')[0]}` : ''}! Acompanhe pelo celular o consumo e as contas da unidade ${i.unit.label} do ${condoName}. Crie o seu acesso por aqui: ${i.url}`;
  const copy = async (i: Invite) => {
    try {
      await navigator.clipboard.writeText(text(i));
      toast(`${i.unit.label}: mensagem copiada`);
    } catch {
      toast('O navegador não deixou copiar', 'error');
    }
  };
  const csv = () => {
    // Aspas e apóstrofo inicial: nome começando com "=" não vira fórmula na planilha.
    const cell = (v: string) => `"${(/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
    const lines = [['Unidade', 'Morador', 'Telefone', 'Link'], ...invites.map((i) => [i.unit.label, i.name ?? '', i.phone ?? '', i.url])];
    const url = URL.createObjectURL(new Blob([`\ufeff${lines.map((l) => l.map(cell).join(';')).join('\r\n')}`], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: `convites-${condoName}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <Modal title={invites.length === 1 ? 'Convite pronto' : `${invites.length} convites prontos`} open wide onClose={onClose}>
      <p className="mb-4 text-sm text-ink-2">Cada link abre só a unidade dele, vale por alguns dias e só pode ser usado uma vez. Copie agora: por segurança ele não aparece de novo, mas você pode gerar outro.</p>
      {invites.length > 1 && (
        <button className="btn mb-3" onClick={csv}>
          <Download size={15} /> Baixar lista
        </button>
      )}
      <ul className="divide-y divide-line rounded-[10px] border border-line">
        {invites.map((i) => (
          <li key={i.unit.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
            <div className="min-w-0 flex-1 basis-40">
              <span className="font-medium">{i.unit.label}</span>
              {i.name && <span className="text-ink-2"> · {i.name}</span>}
              {invites.length === 1 && <div className="break-all text-xs text-ink-3">{i.url}</div>}
            </div>
            {i.email && <Tag tone={i.email === 'sent' ? 'good' : 'warning'}>{i.email === 'sent' ? 'E-mail enviado' : 'E-mail não enviado'}</Tag>}
            <button className="btn" onClick={() => void copy(i)}>
              <Copy size={15} /> Copiar
            </button>
            <a className="btn" href={`https://wa.me/${whatsappNumber(i.phone) ?? ''}?text=${encodeURIComponent(text(i))}`} target="_blank" rel="noreferrer">
              <MessageCircle size={15} /> WhatsApp
            </a>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

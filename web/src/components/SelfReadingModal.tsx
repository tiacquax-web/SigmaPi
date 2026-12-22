import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Download, MessageCircle, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { api, DEMO } from '../lib/api';
import { date } from '../lib/format';
import type { SelfReadingStatus } from '../lib/types';
import { Empty, ErrorBox, Field, Modal, Spinner, Tag, useToast } from './ui';

type Unit = SelfReadingStatus['units'][number];

const linkOf = (token: string) => (DEMO ? `${window.location.href.split('#')[0]}#/autoleitura/${token}` : `${window.location.origin}/autoleitura/${token}`);

/** Dia de hoje mais n, no formato do campo de data. */
function day(n: number) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Número para o WhatsApp, com o 55 do Brasil quando falta. Nulo se não parece um telefone. */
export function whatsappNumber(phone: string | null): string | null {
  const n = phone?.replace(/\D/g, '').replace(/^0+/, '') ?? '';
  if (n.length === 10 || n.length === 11) return `55${n}`;
  return n.length >= 12 && n.length <= 15 ? n : null;
}

/** Autoleitura: abrir o período e mandar a cada unidade o link dela. */
export function SelfReadingModal({ condos, initial, onClose }: { condos: { id: string; name: string }[]; initial: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [condoId, setCondoId] = useState(initial || (condos.length === 1 ? condos[0].id : ''));
  const [closesOn, setClosesOn] = useState(day(5));
  const key = ['self-reading-status', condoId];
  const path = `/admin/field/condominiums/${condoId}/self-reading`;
  const { data, error } = useQuery({ queryKey: key, queryFn: () => api.get<SelfReadingStatus>(path), enabled: !!condoId, refetchInterval: 30_000 });
  const fail = (e: unknown) => toast((e as Error).message, 'error');
  const open = useMutation({ mutationFn: () => api.post<SelfReadingStatus>(path, { closesOn }), onSuccess: (s) => qc.setQueryData(key, s), onError: fail });
  const close = useMutation({ mutationFn: () => api.del<SelfReadingStatus>(path), onSuccess: (s) => qc.setQueryData(key, s), onError: fail });
  const renew = useMutation({
    mutationFn: (u: Unit) => api.post(`/admin/field/units/${u.id}/self-reading-link`),
    onSuccess: (_r, u) => {
      toast(`${u.label}: link novo. O anterior parou de funcionar.`);
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: fail,
  });

  const condoName = condos.find((c) => c.id === condoId)?.name ?? '';
  const period = data?.period?.open ? data.period : null;
  const textFor = (u: Unit) =>
    `Olá${u.responsibleName ? `, ${u.responsibleName.split(' ')[0]}` : ''}! O ${condoName} precisa da leitura do medidor da unidade ${u.label} até ${date(period!.closesAt)}. Tire a foto e envie por aqui: ${linkOf(u.token!)}`;
  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(done);
    } catch {
      toast('O navegador não deixou copiar', 'error');
    }
  };
  const csv = () => {
    // Aspas e apóstrofo inicial: nome começando com "=" não vira fórmula na planilha.
    const cell = (v: string) => `"${(/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
    const lines = [['Unidade', 'Responsável', 'Telefone', 'Situação', 'Link'], ...data!.units.map((u) => [u.label, u.responsibleName ?? '', u.phone ?? '', u.done >= u.meters ? 'Enviada' : 'Falta', linkOf(u.token!)])];
    const url = URL.createObjectURL(new Blob([`\ufeff${lines.map((l) => l.map(cell).join(';')).join('\r\n')}`], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `autoleitura-${condoName}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const missing = data?.units.filter((u) => u.done < u.meters) ?? [];

  return (
    <Modal title="Pedir a leitura aos moradores" open wide onClose={onClose}>
      <p className="mb-4 text-sm text-ink-2">Cada unidade recebe um link próprio, com a marca do condomínio. O morador fotografa o medidor e digita a leitura, sem senha.</p>
      {condos.length > 1 && (
        <Field label="Condomínio">
          <select className="input" value={condoId} onChange={(e) => setCondoId(e.target.value)}>
            <option value="">Escolha o condomínio</option>
            {condos.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {!condoId ? null : error ? (
        <ErrorBox error={error} />
      ) : !data ? (
        <Spinner />
      ) : !data.units.length ? (
        <Empty title="Nenhum medidor para o morador ler">As unidades deste condomínio não têm medidor, ou todos já são lidos por telemetria.</Empty>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-end gap-2">
            <label>
              <span className="label">Receber até</span>
              <input className="input w-auto" type="date" min={day(0)} max={day(60)} value={closesOn} onChange={(e) => setClosesOn(e.target.value)} />
            </label>
            <button className={period ? 'btn' : 'btn btn-primary'} disabled={!closesOn || open.isPending} onClick={() => open.mutate()}>
              {period ? 'Mudar o prazo' : 'Abrir e gerar os links'}
            </button>
            {period && (
              <button className="btn btn-ghost" disabled={close.isPending} onClick={() => close.mutate()}>
                Encerrar agora
              </button>
            )}
          </div>
          {period && (
            <>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  Aberto até <strong>{date(period.closesAt)}</strong>. {data.units.length - missing.length} de {data.units.length} unidades enviaram.
                </span>
                <button className="btn" onClick={csv}>
                  <Download size={15} /> Baixar lista
                </button>
              </div>
              <ul className="divide-y divide-line rounded-[10px] border border-line">
                {data.units.map((u) => {
                  const phone = whatsappNumber(u.phone);
                  const done = u.done >= u.meters;
                  return (
                    <li key={u.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                      <div className="min-w-0 flex-1">
                        <span className="font-medium">{u.label}</span>
                        {u.responsibleName && <span className="text-ink-2"> · {u.responsibleName}</span>}
                      </div>
                      {done ? (
                        <Tag tone="good">
                          <Check size={12} /> Enviada
                        </Tag>
                      ) : (
                        <a className="btn" href={`https://wa.me/${phone ?? ''}?text=${encodeURIComponent(textFor(u))}`} target="_blank" rel="noreferrer" title={phone ? undefined : 'Sem telefone no cadastro: o WhatsApp pergunta para quem enviar'}>
                          <MessageCircle size={15} /> WhatsApp
                        </a>
                      )}
                      <button className="btn btn-ghost p-2" title="Copiar a mensagem com o link" aria-label={`Copiar a mensagem de ${u.label}`} onClick={() => void copy(textFor(u), `${u.label}: mensagem copiada`)}>
                        <Copy size={15} />
                      </button>
                      <button className="btn btn-ghost p-2" title="Trocar o link (o atual para de funcionar)" aria-label={`Trocar o link de ${u.label}`} disabled={renew.isPending} onClick={() => renew.mutate(u)}>
                        <RefreshCw size={15} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}
    </Modal>
  );
}

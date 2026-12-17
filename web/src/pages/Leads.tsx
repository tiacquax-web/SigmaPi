import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Inbox, Mail, MessageCircle, Phone } from 'lucide-react';
import { useState } from 'react';
import { Card, Empty, Field, Modal, PageHeader, Segmented, Spinner, StatTile, Tag, useToast } from '../components/ui';
import { api } from '../lib/api';
import { ago, dateTime, num } from '../lib/format';
import type { Lead, LeadStatus } from '../lib/types';

export const LEAD_STATUS: Record<LeadStatus, string> = {
  novo: 'Novo',
  em_contato: 'Em contato',
  proposta: 'Proposta enviada',
  fechado: 'Fechado',
  descartado: 'Descartado',
};
export const LEAD_PROFILE: Record<string, string> = {
  condominio: 'Condomínio / síndico',
  administradora: 'Administradora',
  prestadora: 'Prestadora de serviços',
  construtora: 'Construtora',
  empresa_medicao: 'Empresa de medição',
  outro: 'Outro',
};
const MEASUREMENT: Record<string, string> = { fotomedicao: 'Fotomedição', telemetria: 'Telemetria', iot: 'IoT / sensores', planilha: 'Planilhas', leitura_manual: 'Leitura manual' };
const UTILITY: Record<string, string> = { agua: 'Água', gas: 'Gás', energia: 'Energia', reservatorios: 'Reservatórios' };

const statusTone = (s: LeadStatus) => (s === 'novo' ? 'accent' : s === 'fechado' ? 'good' : s === 'descartado' ? 'muted' : undefined);
const whatsapp = (phone: string) => {
  const d = phone.replace(/\D/g, '');
  return `https://wa.me/${d.length <= 11 ? `55${d}` : d}`;
};

type Filter = 'abertos' | 'todos' | LeadStatus;

/** Pedidos de orçamento que chegam pelo site institucional. */
export function LeadsPage() {
  const { data, isLoading } = useQuery({ queryKey: ['leads'], queryFn: () => api.get<Lead[]>('/platform/orcamentos'), refetchInterval: 60_000 });
  const [filter, setFilter] = useState<Filter>('abertos');
  const [open, setOpen] = useState<Lead | null>(null);
  const list = (data ?? []).filter((l) => (filter === 'todos' ? true : filter === 'abertos' ? !['fechado', 'descartado'].includes(l.status) : l.status === filter));
  const count = (s: LeadStatus) => (data ?? []).filter((l) => l.status === s).length;
  const month = (data ?? []).filter((l) => Date.now() - new Date(l.createdAt).getTime() < 30 * 86_400_000).length;

  return (
    <>
      <PageHeader title="Pedidos de orçamento" subtitle="Quem pediu orçamento pelo site. Também chegam por e-mail quando o envio de e-mails (SMTP) está configurado." />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Novos" value={num(count('novo'), 0)} tone={count('novo') ? 'warning' : undefined} hint="ainda sem contato" />
        <StatTile label="Em andamento" value={num(count('em_contato') + count('proposta'), 0)} hint="em contato ou com proposta" />
        <StatTile label="Fechados" value={num(count('fechado'), 0)} tone="good" />
        <StatTile label="Últimos 30 dias" value={num(month, 0)} hint="pedidos recebidos" />
      </div>
      <div className="mb-3">
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'abertos', label: 'Em aberto' },
            { value: 'novo', label: 'Novos' },
            { value: 'fechado', label: 'Fechados' },
            { value: 'todos', label: 'Todos' },
          ]}
        />
      </div>
      <Card bodyClass="p-0">
        {isLoading ? (
          <Spinner />
        ) : !list.length ? (
          <Empty icon={<Inbox size={28} />} title="Nenhum pedido aqui">
            Os pedidos feitos no formulário do site aparecem nesta lista.
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Quem pediu</th>
                  <th>Perfil</th>
                  <th>Quer monitorar</th>
                  <th className="text-right">Condomínios</th>
                  <th className="text-right">Unidades</th>
                  <th>Recebido</th>
                  <th>Situação</th>
                </tr>
              </thead>
              <tbody>
                {list.map((l) => (
                  <tr key={l.id} className="cursor-pointer" onClick={() => setOpen(l)}>
                    <td>
                      <div className="font-medium">{l.company || l.name}</div>
                      <div className="text-xs text-ink-3">
                        {l.company ? `${l.name} · ` : ''}
                        {l.email}
                      </div>
                    </td>
                    <td className="text-ink-2">{LEAD_PROFILE[l.profile] ?? l.profile}</td>
                    <td className="text-ink-2">{l.utilities.map((u) => UTILITY[u] ?? u).join(', ') || '—'}</td>
                    <td className="tabular text-right text-ink-2">{l.condominiums != null ? num(l.condominiums, 0) : '—'}</td>
                    <td className="tabular text-right text-ink-2">{l.units != null ? num(l.units, 0) : '—'}</td>
                    <td className="whitespace-nowrap text-ink-2" title={dateTime(l.createdAt)}>
                      {ago(l.createdAt)}
                    </td>
                    <td>
                      <Tag tone={statusTone(l.status)}>{LEAD_STATUS[l.status]}</Tag>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && <LeadModal lead={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function LeadModal({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState<LeadStatus>(lead.status);
  const [notes, setNotes] = useState(lead.notes ?? '');
  const save = useMutation({
    mutationFn: () => api.patch<Lead>(`/platform/orcamentos/${lead.id}`, { status, notes }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['leads'] });
      toast('Pedido atualizado');
      onClose();
    },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  const rows: [string, string | null][] = [
    ['Nome', lead.name],
    ['Empresa / condomínio', lead.company],
    ['Perfil', LEAD_PROFILE[lead.profile] ?? lead.profile],
    ['Cidade', lead.city],
    ['Condomínios atendidos', lead.condominiums != null ? num(lead.condominiums, 0) : null],
    ['Unidades / medidores', lead.units != null ? num(lead.units, 0) : null],
    ['Como mede hoje', (lead.measurementTypes ?? []).map((m) => MEASUREMENT[m] ?? m).join(', ') || null],
    ['Quer monitorar', lead.utilities.map((u) => UTILITY[u] ?? u).join(', ') || null],
    ['Recebido em', dateTime(lead.createdAt)],
  ];
  return (
    <Modal
      title={lead.company || lead.name}
      open
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
            Salvar
          </button>
        </>
      }
    >
      <div className="mb-4 flex flex-wrap gap-2">
        <a className="btn" href={`mailto:${lead.email}?subject=${encodeURIComponent('Orçamento SigmaPi')}`}>
          <Mail size={15} /> {lead.email}
        </a>
        {lead.phone && (
          <>
            <a className="btn" href={`tel:${lead.phone.replace(/[^\d+]/g, '')}`}>
              <Phone size={15} /> {lead.phone}
            </a>
            <a className="btn" href={whatsapp(lead.phone)} target="_blank" rel="noreferrer">
              <MessageCircle size={15} /> WhatsApp
            </a>
          </>
        )}
      </div>
      <dl className="mb-4 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {rows
          .filter((r) => r[1])
          .map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-ink-3">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
      {lead.message && (
        <div className="mb-4 whitespace-pre-wrap rounded-lg border border-line bg-surface-2 p-3 text-sm">{lead.message}</div>
      )}
      <Field label="Situação">
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value as LeadStatus)}>
          {Object.entries(LEAD_STATUS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Anotações da equipe">
        <textarea className="input min-h-24" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: liguei dia 18, pediu proposta para 120 unidades" />
      </Field>
    </Modal>
  );
}

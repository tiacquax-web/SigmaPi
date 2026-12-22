import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Droplets, Gauge, Home, MailWarning, Plus, Siren, Wand2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Card, Empty, ErrorBox, Field, Modal, PageHeader, Spinner, Toggle, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { Condominium, UnitNotifications } from '../lib/types';

export const useCondos = () => useQuery({ queryKey: ['condos'], queryFn: () => api.get<Condominium[]>('/admin/condominiums') });

export const useNotificationStatus = (enabled = true) =>
  useQuery({ queryKey: ['notif-status'], queryFn: () => api.get<{ emailConfigured: boolean; digestCron: string }>('/admin/notifications/status'), enabled });

export const UNIT_NOTIF: Record<UnitNotifications, { label: string; help: string }> = {
  webhook: {
    label: 'Pelo meu sistema (webhook)',
    help: 'O SigmaPi manda o aviso com a unidade, o código dela no seu sistema e o e-mail do responsável. O seu sistema envia o e-mail e guarda o registro.',
  },
  email: { label: 'E-mail direto do SigmaPi', help: 'O próprio SigmaPi manda o e-mail para o responsável da unidade (precisa do servidor de e-mail configurado).' },
  off: { label: 'Não avisar as unidades', help: 'Só síndico, administradora e demais responsáveis recebem os avisos.' },
};

export function CondominiumsPage() {
  const { can, user } = useAuth();
  const restricted = !!user?.condominiumId;
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading, error } = useCondos();
  const status = useNotificationStatus(can('admin'));
  const [editing, setEditing] = useState<Partial<Condominium> | null>(null);
  const importer = useMutation({
    mutationFn: () => api.post<{ condosCreated: number; unitsCreated: number; metersLinked: number; reservoirsLinked?: number }>('/admin/condominiums/import-from-meters'),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['condos'] });
      toast(`${r.condosCreated} condomínios e ${r.unitsCreated} unidades criados; ${r.metersLinked} medidores e ${r.reservoirsLinked ?? 0} reservatórios vinculados`);
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  return (
    <>
      <PageHeader
        title={restricted ? 'Meus condomínios' : 'Condomínios'}
        subtitle="Unidades, responsáveis, consumo de qualquer período e os avisos de cada condomínio."
        actions={
          can('admin') && (
            <>
              <button className="btn" disabled={importer.isPending} onClick={() => importer.mutate()} title="Usa o grupo e a unidade consumidora cadastrados nos medidores; reservatórios do mesmo grupo são vinculados ao condomínio">
                <Wand2 size={15} /> Montar a partir dos medidores e reservatórios
              </button>
              <button className="btn btn-primary" onClick={() => setEditing({})}>
                <Plus size={15} /> Novo condomínio
              </button>
            </>
          )
        }
      />
      {status.data && !status.data.emailConfigured && (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
          <MailWarning size={18} className="mt-0.5 shrink-0 text-warning" />
          <div>
            <div className="font-medium">O servidor de e-mail ainda não está configurado</div>
            <div className="mt-0.5 text-ink-2">
              Os webhooks para o seu sistema já funcionam. Os e-mails para síndico e administradora ficam registrados como “não enviado” até alguém da administração configurar em <Link to="/email" className="underline">E-mail de envio</Link>.
            </div>
          </div>
        </div>
      )}
      {error && <ErrorBox error={error} />}
      {isLoading ? (
        <Spinner />
      ) : !data?.length ? (
        <Card>
          <Empty icon={<Building2 size={28} />} title={restricted ? 'Nenhum condomínio liberado para você' : 'Nenhum condomínio cadastrado'}>
            {restricted ? 'Peça ao administrador para incluir os condomínios que você acompanha.' : <>Cadastre um condomínio ou use “Montar a partir dos medidores e reservatórios”: o SigmaPi cria os condomínios pelo grupo, as unidades pela unidade consumidora de cada medidor e vincula os reservatórios do mesmo grupo. Também dá para vincular reservatórios na aba Reservatórios de cada condomínio.</>}
          </Empty>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.map((c) => (
            <Link key={c.id} to={`/condominios/${c.id}`} className="card block p-5 transition hover:border-accent/50 hover:shadow-md">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate font-semibold">{c.name}</div>
                  <div className="mt-0.5 truncate text-xs text-ink-3">{[c.city, c.externalCode && `Código ${c.externalCode}`].filter(Boolean).join(' · ') || 'Sem cidade cadastrada'}</div>
                </div>
                <Building2 size={18} className="shrink-0 text-ink-3" />
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                <Metric icon={<Home size={14} />} label="Unidades" value={c.unitCount ?? 0} />
                <Metric icon={<Gauge size={14} />} label="Medidores" value={c.meterCount ?? 0} />
                <Metric icon={<Droplets size={14} />} label="Reservatórios" value={c.reservoirCount ?? 0} />
                <Metric icon={<Siren size={14} />} label="Alertas" value={c.openAlerts ?? 0} tone={c.openAlerts ? 'critical' : undefined} />
              </div>
            </Link>
          ))}
        </div>
      )}
      {editing && <CondoForm c={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function Metric({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number; tone?: 'critical' }) {
  return (
    <div className="rounded-lg bg-surface-2 px-3 py-2">
      <div className="flex items-center gap-1 text-[11px] text-ink-3">
        {icon} {label}
      </div>
      <div className={`tabular text-lg font-semibold ${tone === 'critical' ? 'text-critical' : ''}`}>{value}</div>
    </div>
  );
}

export function CondoForm({ c, onClose }: { c: Partial<Condominium>; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({
    name: c.name ?? '',
    externalCode: c.externalCode ?? '',
    document: c.document ?? '',
    address: c.address ?? '',
    city: c.city ?? '',
    groupName: c.groupName ?? '',
    billingDay: c.billingDay ?? 1,
    unitNotifications: c.unitNotifications ?? ('webhook' as UnitNotifications),
    digestEnabled: c.digestEnabled ?? true,
    notes: c.notes ?? '',
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const done = (m: string) => {
    void qc.invalidateQueries({ queryKey: ['condos'] });
    void qc.invalidateQueries({ queryKey: ['condo', c.id] });
    toast(m);
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, billingDay: Number(f.billingDay) || 1 };
      for (const k of ['externalCode', 'document', 'address', 'city', 'groupName', 'notes'] as const) (body as Record<string, unknown>)[k] = f[k] || null;
      return c.id ? api.patch(`/admin/condominiums/${c.id}`, body) : api.post('/admin/condominiums', body);
    },
    onSuccess: () => done(c.id ? 'Condomínio atualizado' : 'Condomínio criado'),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  return (
    <Modal
      title={c.id ? 'Configurações do condomínio' : 'Novo condomínio'}
      open
      wide
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={f.name.trim().length < 2 || save.isPending} onClick={() => save.mutate()}>
            Salvar
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <Field label="Nome">
          <input className="input" value={f.name} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label="Código no seu sistema" hint="Vai junto em todos os avisos e webhooks.">
          <input className="input" value={f.externalCode} onChange={(e) => set('externalCode', e.target.value)} />
        </Field>
        <Field label="CNPJ">
          <input className="input" value={f.document} onChange={(e) => set('document', e.target.value)} />
        </Field>
        <Field label="Cidade">
          <input className="input" value={f.city} onChange={(e) => set('city', e.target.value)} />
        </Field>
      </div>
      <Field label="Endereço">
        <input className="input" value={f.address} onChange={(e) => set('address', e.target.value)} />
      </Field>
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <Field label="Dia de corte da leitura" hint="Início do ciclo de consumo (rateio). Ex.: 1 = do dia 1 ao fim do mês.">
          <input className="input" type="number" min={1} max={28} value={f.billingDay} onChange={(e) => set('billingDay', Number(e.target.value))} />
        </Field>
        <Field label="Grupo no provedor" hint="Nome do grupo dos medidores e reservatórios no provedor, usado para montar e vincular automaticamente.">
          <input className="input" value={f.groupName} onChange={(e) => set('groupName', e.target.value)} />
        </Field>
      </div>
      <Field label="Avisos para as unidades" hint={UNIT_NOTIF[f.unitNotifications].help}>
        <select className="input" value={f.unitNotifications} onChange={(e) => set('unitNotifications', e.target.value as UnitNotifications)}>
          {(Object.keys(UNIT_NOTIF) as UnitNotifications[]).map((k) => (
            <option key={k} value={k}>
              {UNIT_NOTIF[k].label}
            </option>
          ))}
        </select>
      </Field>
      <div className="mb-4 flex items-center justify-between gap-4 rounded-lg bg-surface-2 px-3 py-2.5">
        <div>
          <div className="text-sm font-medium">Resumo diário</div>
          <div className="text-xs text-ink-2">Consumo de ontem, suspeitas de vazamento, reservatórios e alertas, para os responsáveis marcados.</div>
        </div>
        <Toggle checked={f.digestEnabled} onChange={(v) => set('digestEnabled', v)} />
      </div>
      <Field label="Observações">
        <textarea className="input min-h-[70px]" value={f.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>
    </Modal>
  );
}

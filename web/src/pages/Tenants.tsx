import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Briefcase, LogIn, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { Card, Empty, Field, Modal, PageHeader, Spinner, StatTile, Tag, Toggle, useToast } from '../components/ui';
import { actingTenant, api, DEMO } from '../lib/api';
import { num } from '../lib/format';
import type { Tenant, TenantLimits } from '../lib/types';
import { UsageBar } from './Company';

const slugify = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

/** Administração da plataforma: empresas clientes, limites do plano e uso. */
export function TenantsPage() {
  const { data, isLoading } = useQuery({ queryKey: ['tenants'], queryFn: () => api.get<Tenant[]>('/platform/tenants') });
  const [editing, setEditing] = useState<Tenant | 'new' | null>(null);
  const clients = (data ?? []).filter((t) => !t.isPlatform);
  const sum = (k: 'meters' | 'condominiums' | 'readings24h') => clients.reduce((n, t) => n + (t.usage?.[k] ?? 0), 0);

  const enter = (t: Tenant) => {
    if (DEMO) return;
    actingTenant.set(t.slug);
    window.location.assign('/');
  };

  return (
    <>
      <PageHeader
        title="Empresas clientes"
        subtitle="Cada empresa tem seus próprios usuários, condomínios, medidores, integrações e marca. Os dados não se misturam."
        actions={
          <button className="btn btn-primary" onClick={() => setEditing('new')}>
            <Plus size={15} /> Nova empresa
          </button>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Empresas ativas" value={num(clients.filter((t) => t.active).length, 0)} hint={`${clients.length} no total`} />
        <StatTile label="Condomínios" value={num(sum('condominiums'), 0)} hint="das empresas clientes" />
        <StatTile label="Medidores" value={num(sum('meters'), 0)} hint="das empresas clientes" />
        <StatTile label="Leituras em 24 h" value={num(sum('readings24h'), 0)} hint="das empresas clientes" />
      </div>
      <Card bodyClass="p-0">
        {isLoading ? (
          <Spinner />
        ) : !data?.length ? (
          <Empty icon={<Briefcase size={28} />} title="Nenhuma empresa" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Empresa</th>
                  <th>Medidores</th>
                  <th>Condomínios</th>
                  <th>Usuários</th>
                  <th className="text-right">Leituras 24 h</th>
                  <th>Situação</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <div className="flex items-center gap-2.5">
                        <TenantMark t={t} />
                        <div className="min-w-0">
                          <div className="font-medium">
                            {t.name} {t.isPlatform && <Tag tone="accent">sua empresa</Tag>}
                          </div>
                          <div className="text-xs text-ink-3">
                            {t.slug}
                            {t.domains?.length ? ` · ${t.domains.join(', ')}` : ''}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <UsageBar used={t.usage.meters} max={t.limits?.maxMeters} />
                    </td>
                    <td>
                      <UsageBar used={t.usage.condominiums} max={t.limits?.maxCondominiums} />
                    </td>
                    <td>
                      <UsageBar used={t.usage.users} max={t.limits?.maxUsers} />
                    </td>
                    <td className="tabular text-right text-ink-2">{num(t.usage.readings24h, 0)}</td>
                    <td>{t.active ? <Tag tone="good">Ativa</Tag> : <Tag>Suspensa</Tag>}</td>
                    <td className="whitespace-nowrap text-right">
                      {!t.isPlatform && (
                        <button className="btn btn-ghost px-2 py-1 text-xs" disabled={!t.active || DEMO} title={DEMO ? 'Indisponível na demonstração' : 'Acessar o painel desta empresa para dar suporte'} onClick={() => enter(t)}>
                          <LogIn size={14} /> Entrar
                        </button>
                      )}
                      <button className="btn btn-ghost p-1.5" title="Editar" onClick={() => setEditing(t)}>
                        <Pencil size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && <TenantForm t={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function TenantMark({ t }: { t: Tenant }) {
  const color = t.branding?.primaryColor || '#257de0';
  if (t.branding?.logoUrl) return <img src={t.branding.logoUrl} alt="" className="h-8 w-8 shrink-0 rounded-[8px] border border-line bg-white object-contain p-0.5" />;
  return (
    <div className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] text-sm font-semibold text-white" style={{ background: color }}>
      {(t.branding?.productName || t.name).trim().charAt(0).toUpperCase()}
    </div>
  );
}

const LIMITS: { key: keyof TenantLimits; label: string }[] = [
  { key: 'maxMeters', label: 'Medidores' },
  { key: 'maxCondominiums', label: 'Condomínios' },
  { key: 'maxUsers', label: 'Usuários' },
];

function TenantForm({ t, onClose }: { t: Tenant | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(t?.name ?? '');
  const [slug, setSlug] = useState(t?.slug ?? '');
  const [slugTouched, setSlugTouched] = useState(!!t);
  const [color, setColor] = useState(t?.branding?.primaryColor ?? '#257de0');
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [limits, setLimits] = useState<Record<string, string>>(
    Object.fromEntries(LIMITS.map((l) => [l.key, t?.limits?.[l.key] === null || t?.limits?.[l.key] === undefined ? '' : String(t.limits[l.key])])),
  );
  const [aiPhotos, setAiPhotos] = useState(t?.limits?.aiPhotosPerMonth ? String(t.limits.aiPhotosPerMonth) : '');
  const [domains, setDomains] = useState((t?.domains ?? []).join(', '));
  const [notes, setNotes] = useState(t?.notes ?? '');
  const [active, setActive] = useState(t?.active ?? true);

  const save = useMutation({
    mutationFn: () => {
      const lim = { ...Object.fromEntries(LIMITS.map((l) => [l.key, limits[l.key] === '' ? null : Number(limits[l.key])])), aiPhotosPerMonth: aiPhotos === '' ? null : Number(aiPhotos) };
      const doms = domains
        .split(/[\s,;]+/)
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean);
      const common = { name, limits: lim, domains: doms, notes: notes || undefined, branding: { primaryColor: color } };
      return t
        ? api.patch(`/platform/tenants/${t.id}`, { ...common, ...(t.isPlatform ? {} : { active }) })
        : api.post('/platform/tenants', { ...common, slug, adminName, adminEmail, adminPassword });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tenants'] });
      toast(t ? 'Empresa atualizada' : `Empresa criada. ${adminName} já pode entrar com ${adminEmail}.`);
      onClose();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  const valid = name.trim().length >= 2 && (t || (slug && adminName.trim().length >= 2 && adminEmail.includes('@') && adminPassword.length >= 8));
  return (
    <Modal
      title={t ? `Editar ${t.name}` : 'Nova empresa cliente'}
      open
      wide
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            {t ? 'Salvar' : 'Criar empresa'}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-x-4 md:grid-cols-2">
        <Field label="Nome da empresa">
          <input
            className="input"
            value={name}
            autoFocus
            onChange={(e) => {
              setName(e.target.value);
              if (!slugTouched) setSlug(slugify(e.target.value));
            }}
          />
        </Field>
        <Field label="Identificador" hint="Usado no link de acesso (?empresa=…). Não muda depois.">
          <input
            className="input font-mono"
            value={slug}
            disabled={!!t}
            onChange={(e) => {
              setSlugTouched(true);
              setSlug(slugify(e.target.value));
            }}
          />
        </Field>
      </div>

      {!t && (
        <div className="mb-3 rounded-[10px] border border-line bg-surface-2 p-3">
          <div className="mb-2 text-sm font-semibold">Primeiro administrador da empresa</div>
          <div className="grid grid-cols-1 gap-x-4 md:grid-cols-3">
            <Field label="Nome">
              <input className="input" value={adminName} onChange={(e) => setAdminName(e.target.value)} />
            </Field>
            <Field label="E-mail">
              <input className="input" type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} />
            </Field>
            <Field label="Senha inicial" hint="Mínimo de 8 caracteres.">
              <input className="input" type="password" autoComplete="new-password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} />
            </Field>
          </div>
          <p className="text-xs text-ink-3">Depois de entrar, o administrador troca a senha, envia o logo e cadastra a equipe e os condomínios.</p>
        </div>
      )}

      <div className="label mb-1.5">Limites do plano (vazio = sem limite)</div>
      <div className="mb-3 grid grid-cols-3 gap-3">
        {LIMITS.map((l) => (
          <label key={l.key} className="block">
            <span className="text-xs text-ink-2">{l.label}</span>
            <input className="input mt-1" type="number" min={0} value={limits[l.key]} onChange={(e) => setLimits((x) => ({ ...x, [l.key]: e.target.value }))} />
          </label>
        ))}
      </div>
      <Field label="Fotos lidas por IA por mês (vazio = desligado)" hint="Cada foto tem custo na conta da plataforma. Depois de liberar, a empresa liga a opção em Leituras em campo › Ajustes.">
        <input className="input max-w-40" type="number" min={0} value={aiPhotos} onChange={(e) => setAiPhotos(e.target.value)} />
      </Field>

      <div className="grid grid-cols-1 gap-x-4 md:grid-cols-[auto_1fr]">
        <Field label="Cor principal">
          <input type="color" className="h-9 w-14 cursor-pointer rounded-[8px] border border-line bg-surface p-1" value={color} onChange={(e) => setColor(e.target.value)} />
        </Field>
        <Field label="Endereços próprios" hint="Ex.: painel.empresa.com.br (o domínio precisa apontar para este servidor). Separe por vírgula.">
          <input className="input" value={domains} onChange={(e) => setDomains(e.target.value)} placeholder="painel.empresa.com.br" />
        </Field>
      </div>
      <Field label="Observações internas" hint="Só a plataforma vê. Ex.: contrato, contato comercial.">
        <textarea className="input min-h-[64px]" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      {t && !t.isPlatform && (
        <Field label="Empresa ativa" hint="Suspensa: ninguém da empresa entra no painel e as chaves de API param de funcionar. Os dados ficam guardados.">
          <Toggle checked={active} onChange={setActive} />
        </Field>
      )}
    </Modal>
  );
}

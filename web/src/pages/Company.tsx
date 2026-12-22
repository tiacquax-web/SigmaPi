import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Mail } from 'lucide-react';
import { ReactNode, useEffect, useState } from 'react';
import { AppIconField } from '../components/AppIconField';
import { BrandPreview, ColorInput, DEFAULT_COLOR, LogoInput, ProfileFields, trimmed } from '../components/BrandFields';
import { Card, Field, PageHeader, Spinner, Tag, Toggle, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { num } from '../lib/format';
import type { OrgProfile, Tenant, TenantBranding, TenantLimits, TenantUsage } from '../lib/types';

export function CompanyPage() {
  const { data, isLoading } = useQuery({ queryKey: ['own-tenant'], queryFn: () => api.get<Tenant>('/admin/tenant') });
  if (isLoading || !data) return <Spinner />;
  return (
    <>
      <PageHeader title="Empresa e marca" subtitle="Como o painel, os e-mails, as planilhas e os PDFs aparecem para a sua equipe e seus clientes. Cada condomínio pode ter a própria marca, na aba Marca e dados dele." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.4fr_1fr]">
        <BrandForm tenant={data} />
        <div className="space-y-4">
          <PlanCard limits={data.limits} usage={data.usage} />
          <AccessCard tenant={data} />
        </div>
      </div>
    </>
  );
}

function BrandForm({ tenant }: { tenant: Tenant }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { refresh } = useAuth();
  const [name, setName] = useState(tenant.name);
  const [b, setB] = useState<TenantBranding>(tenant.branding ?? {});
  const [profile, setProfile] = useState<OrgProfile>(tenant.profile ?? {});
  useEffect(() => {
    setName(tenant.name);
    setB(tenant.branding ?? {});
    setProfile(tenant.profile ?? {});
  }, [tenant]);
  const set = (k: keyof TenantBranding, v: string | boolean) => setB((x) => ({ ...x, [k]: v }));

  const save = useMutation({
    mutationFn: () => {
      return api.patch<Tenant>('/admin/tenant', { name: name.trim(), branding: trimmed(b), profile: trimmed(profile) });
    },
    onSuccess: async () => {
      await refresh();
      void qc.invalidateQueries({ queryKey: ['own-tenant'] });
      toast('Marca atualizada');
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  const color = b.primaryColor || DEFAULT_COLOR;
  const product = b.productName || name;
  return (
    <Card title="Marca">
      <div className="grid grid-cols-1 gap-x-4 md:grid-cols-2">
        <Field label="Nome da empresa">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Nome exibido no painel" hint="Ex.: o nome do seu produto. Vazio usa o nome da empresa.">
          <input className="input" value={b.productName ?? ''} placeholder={name} onChange={(e) => set('productName', e.target.value)} />
        </Field>
      </div>

      <LogoInput value={b.logoUrl} onChange={(v) => set('logoUrl', v)} />
      <AppIconField value={b.iconUrl} onChange={(v) => set('iconUrl', v)} />
      <div className="grid grid-cols-1 gap-x-4 md:grid-cols-2">
        <ColorInput label="Cor principal" hint="Botões, menus e destaques do painel, dos e-mails e dos documentos." value={b.primaryColor} fallback={DEFAULT_COLOR} onChange={(v) => set('primaryColor', v)} />
        <ColorInput label="Cor de apoio" hint="Detalhes dos PDFs. Vazio usa a principal." value={b.secondaryColor} fallback={color} onChange={(v) => set('secondaryColor', v)} />
      </div>
      <Field label="Rodapé dos documentos e e-mails" hint="Ex.: horário de atendimento.">
        <input className="input" maxLength={300} value={b.footerText ?? ''} onChange={(e) => set('footerText', e.target.value)} />
      </Field>

      <div className="mt-2 border-t border-line pt-4">
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <Building2 size={15} /> Dados e contatos da empresa
        </div>
        <p className="mb-3 text-xs text-ink-3">Vão no cabeçalho dos PDFs e das planilhas e no rodapé dos e-mails.</p>
        <ProfileFields value={profile} onChange={setProfile} />
      </div>

      <div className="mt-2 border-t border-line pt-4">
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <Mail size={15} /> E-mails enviados aos síndicos e administradoras
        </div>
        <div className="grid grid-cols-1 gap-x-4 md:grid-cols-3">
          <Field label="Nome do remetente">
            <input className="input" value={b.emailFromName ?? ''} placeholder={product} onChange={(e) => set('emailFromName', e.target.value)} />
          </Field>
          <Field label="E-mail do remetente" hint="Precisa ser aceito pelo servidor de e-mail. Vazio usa o padrão.">
            <input className="input" type="email" value={b.emailFrom ?? ''} placeholder="alertas@suaempresa.com.br" onChange={(e) => set('emailFrom', e.target.value)} />
          </Field>
          <Field label="E-mail de suporte" hint="Aparece no login e no rodapé dos e-mails.">
            <input className="input" type="email" value={b.supportEmail ?? ''} onChange={(e) => set('supportEmail', e.target.value)} />
          </Field>
        </div>
      </div>

      {!tenant.isPlatform && (
        <label className="mb-4 flex items-center gap-3 text-sm">
          <Toggle checked={!!b.showPoweredBy} onChange={(v) => set('showPoweredBy', v)} />
          <span>
            Mostrar &quot;powered by SigmaPi&quot; no painel e nos e-mails
            <span className="block text-xs text-ink-3">Desligado, os condomínios e moradores veem só a sua marca.</span>
          </span>
        </label>
      )}

      <div className="mb-4 mt-1">
        <BrandPreview
          name={product}
          logoUrl={b.logoUrl}
          color={color}
          org={profile}
          condoName="Residencial Exemplo"
          footerText={b.footerText}
          support={[b.supportEmail || profile.email, profile.phone || profile.whatsapp].filter(Boolean).join(' ou ')}
          poweredBy={!tenant.isPlatform && b.showPoweredBy}
        />
      </div>

      <button className="btn btn-primary" disabled={name.trim().length < 2 || save.isPending} onClick={() => save.mutate()}>
        Salvar marca
      </button>
    </Card>
  );
}

const LIMIT_ROWS: { key: keyof TenantLimits; usage: keyof TenantUsage; label: string }[] = [
  { key: 'maxMeters', usage: 'meters', label: 'Medidores' },
  { key: 'maxCondominiums', usage: 'condominiums', label: 'Condomínios' },
  { key: 'maxUsers', usage: 'users', label: 'Usuários' },
];

export function UsageBar({ used, max }: { used: number; max?: number | null }) {
  if (max === null || max === undefined) return <span className="tabular text-ink-2">{num(used, 0)} <span className="text-ink-3">· sem limite</span></span>;
  const pct = max > 0 ? Math.min(100, (used / max) * 100) : 100;
  const tone = pct >= 100 ? 'var(--critical)' : pct >= 85 ? 'var(--warning)' : 'var(--accent)';
  return (
    <div className="min-w-[120px]">
      <div className="tabular text-ink-2">
        {num(used, 0)} de {num(max, 0)}
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: tone }} />
      </div>
    </div>
  );
}

function PlanCard({ limits, usage }: { limits: TenantLimits; usage: TenantUsage }) {
  return (
    <Card title="Plano e uso">
      <div className="space-y-3 text-sm">
        {LIMIT_ROWS.map((r) => (
          <Row key={r.key} label={r.label}>
            <UsageBar used={usage[r.usage]} max={limits?.[r.key]} />
          </Row>
        ))}
        <Row label="Leituras nas últimas 24 h">
          <span className="tabular text-ink-2">{num(usage.readings24h, 0)}</span>
        </Row>
      </div>
      <p className="mt-3 text-xs text-ink-3">Para ampliar os limites, fale com o suporte da plataforma.</p>
    </Card>
  );
}

function AccessCard({ tenant }: { tenant: Tenant }) {
  const link = `${window.location.origin}/?empresa=${tenant.slug}`;
  return (
    <Card title="Endereço de acesso">
      <Field label="Link com a sua marca na tela de login">
        <input className="input font-mono text-xs" readOnly value={link} onFocus={(e) => e.target.select()} />
      </Field>
      <div className="label mb-1.5">Endereços próprios</div>
      {tenant.domains?.length ? (
        <div className="flex flex-wrap gap-1.5">
          {tenant.domains.map((d) => (
            <Tag key={d} tone="accent">
              {d}
            </Tag>
          ))}
        </div>
      ) : (
        <p className="text-xs text-ink-3">Para usar um endereço como painel.suaempresa.com.br, aponte o domínio para este servidor e peça ao suporte para cadastrá-lo.</p>
      )}
    </Card>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-ink-2">{label}</span>
      {children}
    </div>
  );
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ImageUp, Mail, Trash2 } from 'lucide-react';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { AppIconField } from '../components/AppIconField';
import { Card, Field, PageHeader, Spinner, Tag, Toggle, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { num } from '../lib/format';
import type { Tenant, TenantBranding, TenantLimits, TenantUsage } from '../lib/types';

/** Lê um arquivo de imagem como data URL (o backend aceita até ~300 KB). */
export function readLogo(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|svg\+xml|webp)$/.test(file.type)) return reject(new Error('Use PNG, JPG, SVG ou WebP'));
    if (file.size > 300 * 1024) return reject(new Error('Logo muito grande: use uma imagem de até 300 KB'));
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Não foi possível ler a imagem'));
    r.readAsDataURL(file);
  });
}

export function CompanyPage() {
  const { data, isLoading } = useQuery({ queryKey: ['own-tenant'], queryFn: () => api.get<Tenant>('/admin/tenant') });
  if (isLoading || !data) return <Spinner />;
  return (
    <>
      <PageHeader title="Empresa e marca" subtitle="Como o painel, a tela de login e os e-mails aparecem para a sua equipe e seus clientes." />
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
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setName(tenant.name);
    setB(tenant.branding ?? {});
  }, [tenant]);
  const set = (k: keyof TenantBranding, v: string | boolean) => setB((x) => ({ ...x, [k]: v }));

  const save = useMutation({
    mutationFn: () => {
      // Campo vazio apaga o valor salvo.
      const branding = Object.fromEntries(Object.entries(b).map(([k, v]) => [k, (v ?? '').trim()]));
      return api.patch<Tenant>('/admin/tenant', { name, branding });
    },
    onSuccess: async () => {
      await refresh();
      void qc.invalidateQueries({ queryKey: ['own-tenant'] });
      toast('Marca atualizada');
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  const color = b.primaryColor || '#257de0';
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

      <Field label="Logo" hint="PNG, JPG, SVG ou WebP de até 300 KB, ou o endereço https da imagem. Nos e-mails só aparece quando é um endereço https.">
        <div className="flex flex-wrap items-center gap-3">
          <div className="grid h-14 w-28 place-items-center rounded-[10px] border border-line bg-surface-2 p-2">
            {b.logoUrl ? <img src={b.logoUrl} alt="Logo" className="max-h-10 max-w-full object-contain" /> : <span className="text-xs text-ink-3">Sem logo</span>}
          </div>
          <button className="btn" onClick={() => file.current?.click()}>
            <ImageUp size={15} /> Enviar imagem
          </button>
          {b.logoUrl && (
            <button className="btn btn-ghost" onClick={() => set('logoUrl', '')}>
              <Trash2 size={14} /> Remover
            </button>
          )}
          <input
            ref={file}
            type="file"
            accept="image/png,image/jpeg,image/svg+xml,image/webp"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                set('logoUrl', await readLogo(f));
              } catch (err) {
                toast((err as Error).message, 'error');
              }
            }}
          />
        </div>
        <input
          className="input mt-2"
          placeholder="https://suaempresa.com.br/logo.png"
          value={b.logoUrl?.startsWith('data:') ? '' : (b.logoUrl ?? '')}
          onChange={(e) => set('logoUrl', e.target.value)}
        />
      </Field>

      <AppIconField value={b.iconUrl} onChange={(v) => set('iconUrl', v)} />

      <Field label="Cor principal" hint="Botões, menus e destaques do painel e dos e-mails.">
        <div className="flex items-center gap-2">
          <input type="color" className="h-9 w-12 cursor-pointer rounded-[8px] border border-line bg-surface p-1" value={color} onChange={(e) => set('primaryColor', e.target.value)} />
          <input className="input w-32 font-mono" value={b.primaryColor ?? ''} placeholder="#257de0" onChange={(e) => set('primaryColor', e.target.value)} />
          {b.primaryColor && (
            <button className="btn btn-ghost text-xs" onClick={() => set('primaryColor', '')}>
              Usar a padrão
            </button>
          )}
        </div>
      </Field>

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
        <div className="label mb-1.5">Prévia do e-mail</div>
        <div className="overflow-hidden rounded-[10px] border border-line bg-white text-[#191919]">
          <div className="flex items-center gap-2 px-4 py-3" style={{ borderBottom: `3px solid ${color}` }}>
            {b.logoUrl ? (
              <img src={b.logoUrl} alt="" className="h-6 max-w-[120px] object-contain" />
            ) : (
              <span className="grid h-6 w-6 place-items-center rounded-[6px] text-xs font-semibold text-white" style={{ background: color }}>
                {product.trim().charAt(0).toUpperCase()}
              </span>
            )}
            <span className="text-sm font-semibold">{product}</span>
          </div>
          <div className="px-4 py-3">
            <div className="text-[15px] font-semibold">Resumo do dia</div>
            <div className="text-xs text-[#5f6368]">Residencial Exemplo</div>
          </div>
          <div className="border-t border-[#eef0f3] px-4 py-2 text-[11px] text-[#8a8f98]">
            Mensagem automática de {product}.{b.supportEmail ? ` Dúvidas: ${b.supportEmail}.` : ''}
            {!tenant.isPlatform && b.showPoweredBy && <div className="mt-1 text-[10px] text-[#b0b4ba]">powered by SigmaPi</div>}
          </div>
        </div>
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

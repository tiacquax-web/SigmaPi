import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import type { BrandOrg, CondoBranding, CondoBrandSettings, Condominium, OrgProfile } from '../lib/types';
import { AppIconField } from './AppIconField';
import { BrandPreview, ColorInput, LogoInput, ProfileFields, trimmed } from './BrandFields';
import { Card, ErrorBox, Field, Spinner, useToast } from './ui';

/** Campos vazios da empresa vêm como null; o formulário usa ausente. */
const fromOrg = (o: BrandOrg) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null)) as OrgProfile;

/** Marca, dados cadastrais e contatos do condomínio. O que ficar vazio usa os da empresa. */
export function CondoBrandTab({ condo }: { condo: Condominium }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['condo-branding', condo.id],
    queryFn: () => api.get<CondoBrandSettings>(`/admin/condominiums/${condo.id}/branding`),
    // Atualizar sozinho apagaria o que está sendo digitado.
    refetchOnWindowFocus: false,
  });
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error} />;
  return <BrandForm condo={condo} data={data} />;
}

function BrandForm({ condo, data }: { condo: Condominium; data: CondoBrandSettings }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [b, setB] = useState<CondoBranding>(data.branding);
  const [profile, setProfile] = useState<OrgProfile>(data.profile);
  const set = (k: keyof CondoBranding, v: string) => setB((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: () => api.patch<CondoBrandSettings>(`/admin/condominiums/${condo.id}/branding`, { branding: trimmed(b), profile: trimmed(profile) }),
    onSuccess: (r) => {
      qc.setQueryData(['condo-branding', condo.id], r);
      void qc.invalidateQueries({ queryKey: ['condo', condo.id] });
      void qc.invalidateQueries({ queryKey: ['condos'] });
      setB(r.branding);
      setProfile(r.profile);
      toast('Marca e dados do condomínio salvos');
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  // Prévia com a mesma regra do servidor (resolveBrand).
  const own = !!(b.logoUrl || b.displayName);
  const tenant = data.inherited;
  const company = tenant.company;
  const name = b.displayName || (b.logoUrl ? condo.name : tenant.displayName);
  const color = b.primaryColor || tenant.primaryColor;
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.4fr_1fr]">
      <div className="space-y-4">
        <Card title="Marca do condomínio">
          <p className="mb-4 text-sm text-ink-2">Aparece no painel do síndico, nos e-mails, nas planilhas e nos PDFs deste condomínio. O que ficar vazio usa a marca da sua empresa.</p>
          <LogoInput value={b.logoUrl} inherited={b.displayName ? null : tenant.logoUrl} onChange={(v) => set('logoUrl', v)} />
          <AppIconField value={b.iconUrl} onChange={(v) => set('iconUrl', v)} />
          <div className="grid grid-cols-1 gap-x-4 md:grid-cols-2">
            <Field label="Nome exibido" hint="Vazio usa o nome do condomínio, se ele tiver logo próprio, ou o da empresa.">
              <input className="input" value={b.displayName ?? ''} placeholder={b.logoUrl ? condo.name : tenant.displayName} onChange={(e) => set('displayName', e.target.value)} />
            </Field>
            <Field label="Nome do remetente dos e-mails">
              <input className="input" value={b.emailFromName ?? ''} placeholder={name} onChange={(e) => set('emailFromName', e.target.value)} />
            </Field>
            <ColorInput label="Cor principal" value={b.primaryColor} fallback={tenant.primaryColor} onChange={(v) => set('primaryColor', v)} />
            <ColorInput label="Cor de apoio" hint="Detalhes dos PDFs. Vazio usa a principal." value={b.secondaryColor} fallback={color} onChange={(v) => set('secondaryColor', v)} />
          </div>
          <Field label="Rodapé dos documentos e e-mails" hint="Ex.: horário de atendimento da administração.">
            <input className="input" maxLength={300} value={b.footerText ?? ''} placeholder={tenant.footerText ?? ''} onChange={(e) => set('footerText', e.target.value)} />
          </Field>
        </Card>
        <Card title="Dados e contatos do condomínio">
          <ProfileFields value={profile} onChange={setProfile} />
        </Card>
        <button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
          Salvar marca e dados
        </button>
      </div>
      <Card title="Prévia" className="self-start">
        <BrandPreview
          name={name}
          logoUrl={b.logoUrl || (b.displayName ? null : tenant.logoUrl)}
          color={color}
          org={own ? profile : fromOrg(company)}
          condoName={condo.name}
          footerText={b.footerText || tenant.footerText}
          issuedBy={own ? company.name : null}
          support={[tenant.supportEmail, tenant.supportPhone].filter(Boolean).join(' ou ')}
          poweredBy={tenant.showPoweredBy}
        />
      </Card>
    </div>
  );
}

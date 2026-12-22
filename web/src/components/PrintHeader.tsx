import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useBrand } from '../lib/branding';
import type { CondoBrandSettings } from '../lib/types';

/** Cabeçalho com a marca, só na impressão. Com condomínio, usa a marca e os dados dele. */
export function PrintHeader({ condominiumId }: { condominiumId?: string }) {
  const brand = useBrand();
  const { data } = useQuery({
    queryKey: ['condo-branding', condominiumId],
    queryFn: () => api.get<CondoBrandSettings>(`/admin/condominiums/${condominiumId}/branding`),
    enabled: !!condominiumId,
  });
  const r = condominiumId ? data?.resolved : undefined;
  const logo = r ? r.logoUrl : brand.logoUrl;
  const name = r?.displayName ?? brand.productName;
  const org = r?.condominium;
  const details = org ? [org.name !== name && org.name, org.document && `CNPJ ${org.document}`, org.addressLine] : [brand.supportEmail, brand.supportPhone];
  return (
    <div className="mb-5 hidden items-center gap-3 border-b-[3px] pb-3 print:flex" style={{ borderColor: r?.primaryColor ?? 'var(--accent)' }}>
      {logo && <img src={logo} alt="" className="max-h-12 max-w-[180px] object-contain" />}
      <div>
        <div className="text-base font-semibold">{name}</div>
        <div className="text-xs text-ink-2">{details.filter(Boolean).join(' · ')}</div>
      </div>
    </div>
  );
}

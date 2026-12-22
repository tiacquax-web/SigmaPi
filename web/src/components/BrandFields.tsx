import { ImageUp, Trash2 } from 'lucide-react';
import { useRef } from 'react';
import { readLogo } from '../lib/image';
import type { OrgProfile } from '../lib/types';
import { Field, useToast } from './ui';

export const DEFAULT_COLOR = '#257de0';

/** Mesma regra dos documentos: branco em cores escuras, quase preto nas claras. */
export function inkOn(hex: string) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return '#ffffff';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 165 ? '#111111' : '#ffffff';
}

export function LogoInput({ value, inherited, onChange }: { value?: string; inherited?: string | null; onChange: (v: string) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const shown = value || inherited;
  return (
    // div em vez de Field: um <label> em volta abriria o seletor de arquivo a cada clique.
    <div className="mb-4">
      <span className="label">Logo</span>
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid h-14 w-32 place-items-center rounded-[10px] border border-line bg-white p-2">
          {shown ? <img src={shown} alt="Logo" className={`max-h-10 max-w-full object-contain ${value ? '' : 'opacity-40'}`} /> : <span className="text-xs text-[#8a8f98]">Sem logo</span>}
        </div>
        <button type="button" className="btn" onClick={() => file.current?.click()}>
          <ImageUp size={15} /> Enviar imagem
        </button>
        {value && (
          <button type="button" className="btn btn-ghost" onClick={() => onChange('')}>
            <Trash2 size={14} /> Remover
          </button>
        )}
        {!value && inherited && <span className="text-xs text-ink-3">Usando o logo da empresa</span>}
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
              onChange(await readLogo(f));
            } catch (err) {
              toast((err as Error).message, 'error');
            }
          }}
        />
      </div>
      <input
        className="input mt-2"
        aria-label="Endereço do logo"
        placeholder="ou o endereço da imagem: https://suaempresa.com.br/logo.png"
        value={value?.startsWith('data:') ? '' : (value ?? '')}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="mt-1 block text-xs text-ink-3">PNG, JPG, SVG ou WebP. De preferência com fundo transparente: aparece no painel, nos e-mails, no Excel e no PDF.</span>
    </div>
  );
}

export function ColorInput({ label, hint, value, fallback, onChange }: { label: string; hint?: string; value?: string; fallback: string; onChange: (v: string) => void }) {
  return (
    <Field label={label} hint={hint}>
      <div className="flex items-center gap-2">
        <input type="color" className="h-9 w-12 cursor-pointer rounded-[8px] border border-line bg-surface p-1" value={/^#[0-9a-f]{6}$/i.test(value ?? '') ? value : fallback} onChange={(e) => onChange(e.target.value)} />
        <input className="input w-28 font-mono" value={value ?? ''} placeholder={fallback} onChange={(e) => onChange(e.target.value)} />
        {value && (
          <button type="button" className="btn btn-ghost text-xs" onClick={() => onChange('')}>
            Usar a padrão
          </button>
        )}
      </div>
    </Field>
  );
}

const PROFILE: { key: keyof OrgProfile; label: string; type?: string; placeholder?: string; wide?: boolean }[] = [
  { key: 'legalName', label: 'Razão social', wide: true },
  { key: 'document', label: 'CNPJ', placeholder: '00.000.000/0000-00' },
  { key: 'phone', label: 'Telefone' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'email', label: 'E-mail', type: 'email' },
  { key: 'website', label: 'Site' },
  { key: 'zipCode', label: 'CEP' },
  { key: 'address', label: 'Endereço', wide: true },
  { key: 'city', label: 'Cidade' },
  { key: 'state', label: 'UF', placeholder: 'SP' },
];

export function ProfileFields({ value, onChange }: { value: OrgProfile; onChange: (v: OrgProfile) => void }) {
  return (
    <div className="grid grid-cols-1 gap-x-4 md:grid-cols-2">
      {PROFILE.map((f) => (
        <div key={f.key} className={f.wide ? 'md:col-span-2' : ''}>
          <Field label={f.label}>
            <input
              className="input"
              type={f.type ?? 'text'}
              maxLength={f.key === 'state' ? 2 : undefined}
              placeholder={f.placeholder}
              value={value[f.key] ?? ''}
              onChange={(e) => onChange({ ...value, [f.key]: f.key === 'state' ? e.target.value.toUpperCase() : e.target.value })}
            />
          </Field>
        </div>
      ))}
    </div>
  );
}

/** Apara os textos; vazio vai como '' para apagar o que estava salvo. */
export function trimmed<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])) as T;
}

export interface BrandPreviewData {
  name: string;
  logoUrl?: string | null;
  color: string;
  org?: OrgProfile;
  condoName: string;
  footerText?: string | null;
  issuedBy?: string | null;
  support?: string | null;
  poweredBy?: boolean;
}

/** Como ficam os e-mails e o cabeçalho dos documentos. */
export function BrandPreview(p: BrandPreviewData) {
  const ink = inkOn(p.color);
  const mark = p.logoUrl ? (
    <img src={p.logoUrl} alt="" className="h-8 max-w-[130px] object-contain" />
  ) : (
    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[6px] text-xs font-semibold" style={{ background: p.color, color: ink }}>
      {p.name.trim().charAt(0).toUpperCase()}
    </span>
  );
  const org = p.org ?? {};
  return (
    <div className="space-y-4">
      <div>
        <div className="label mb-1.5">E-mail</div>
        <div className="overflow-hidden rounded-[10px] border border-line bg-white text-[#191919]">
          <div className="flex items-center gap-2 px-4 py-3" style={{ borderBottom: `3px solid ${p.color}` }}>
            {mark}
            <span className="text-sm font-semibold">{p.name}</span>
          </div>
          <div className="px-4 py-3">
            <div className="text-[15px] font-semibold">Resumo do dia</div>
            <div className="text-xs text-[#5f6368]">{p.condoName}</div>
          </div>
          <div className="border-t border-[#eef0f3] px-4 py-2 text-[11px] text-[#8a8f98]">
            Mensagem automática de {p.name}
            {p.issuedBy && `, enviada por ${p.issuedBy}`}.{p.support && ` Dúvidas: ${p.support}.`}
            {p.footerText && <div className="mt-1">{p.footerText}</div>}
            {p.poweredBy && <div className="mt-1 text-[10px] text-[#b0b4ba]">powered by SigmaPi</div>}
          </div>
        </div>
      </div>
      <div>
        <div className="label mb-1.5">PDF e Excel</div>
        <div className="overflow-hidden rounded-[10px] border border-line bg-white p-4 text-[#191919]">
          <div className="flex items-center gap-2 pb-2" style={{ borderBottom: `2px solid ${p.color}` }}>
            {mark}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{p.name}</div>
              <div className="truncate text-[10px] text-[#5f6368]">{[org.legalName, org.document && `CNPJ ${org.document}`].filter(Boolean).join(' · ')}</div>
            </div>
            <div className="max-w-[45%] text-right text-[10px] text-[#5f6368]">
              <div className="truncate">{[org.phone, org.email].filter(Boolean).join(' · ')}</div>
              <div className="truncate">{[org.address, [org.city, org.state].filter(Boolean).join('/')].filter(Boolean).join(' · ')}</div>
            </div>
          </div>
          <div className="mt-3 text-sm font-semibold">Consumo por unidade</div>
          <div className="mt-2 grid grid-cols-3 px-2 py-1 text-[10px] font-semibold" style={{ background: p.color, color: ink }}>
            <span>Unidade</span>
            <span>Medidor</span>
            <span className="text-right">Consumo</span>
          </div>
          <div className="grid grid-cols-3 px-2 py-1 text-[10px]">
            <span>Torre A · 101</span>
            <span>HID-001</span>
            <span className="text-right">11,533 m³</span>
          </div>
        </div>
      </div>
    </div>
  );
}

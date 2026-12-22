import { inkOn, ResolvedBrand } from '../branding/brand.js';

/** Modelos de e-mail (HTML simples, compatível com os principais leitores). */
export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const nf = (v: number | null | undefined, d = 2) =>
  v === null || v === undefined ? '—' : new Intl.NumberFormat('pt-BR', { maximumFractionDigits: d }).format(v);

export const fmtNum = nf;
export const fmtDate = (d: Date | string | null | undefined) =>
  d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: process.env.APP_TIMEZONE ?? 'America/Sao_Paulo' }) : '—';
export const unitOf = (u: string) => (u === 'm3' ? 'm³' : u);

export function layout(title: string, intro: string, body: string): string {
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f4f5f7;font-family:Segoe UI,Arial,sans-serif;color:#191919">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border-radius:12px;border:1px solid #e5e7eb">
%%BRAND_HEADER%%
<tr><td style="padding:24px 28px"><h1 style="margin:0 0 6px;font-size:20px">${esc(title)}</h1><p style="margin:0 0 18px;color:#5f6368;font-size:14px">${intro}</p>${body}</td></tr>
%%BRAND_FOOTER%%
</table></td></tr></table></body></html>`;
}

export function table(headers: string[], rows: (string | number | null)[][], alignRight: number[] = []): string {
  if (!rows.length) return '<p style="color:#8a8f98;font-size:14px">Nada a mostrar.</p>';
  const th = headers.map((h, i) => `<th style="text-align:${alignRight.includes(i) ? 'right' : 'left'};font-size:11px;color:#8a8f98;font-weight:600;padding:6px 8px;border-bottom:1px solid #eef0f3">${esc(h)}</th>`).join('');
  const tr = rows
    .map((r) => `<tr>${r.map((c, i) => `<td style="padding:7px 8px;border-bottom:1px solid #f3f4f6;font-size:13px;text-align:${alignRight.includes(i) ? 'right' : 'left'}">${esc(c ?? '—')}</td>`).join('')}</tr>`)
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 20px">${`<tr>${th}</tr>`}${tr}</table>`;
}

export function section(title: string, html: string) {
  return `<h2 style="font-size:15px;margin:18px 0 8px">${esc(title)}</h2>${html}`;
}

export function kpis(items: { label: string; value: string; tone?: 'red' }[]) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px"><tr>${items
    .map(
      (k) =>
        `<td style="padding:12px;background:#f8f9fb;border-radius:8px;border:4px solid #fff"><div style="font-size:12px;color:#5f6368">${esc(k.label)}</div><div style="font-size:20px;font-weight:600;color:${k.tone === 'red' ? '#dc3c3d' : '#191919'}">${esc(k.value)}</div></td>`,
    )
    .join('')}</tr></table>`;
}

export function textVersion(title: string, lines: string[]) {
  return [title, '', ...lines, '', '— %%BRAND_NAME%%'].join('\n');
}

/** Botão na cor da empresa, com o endereço escrito embaixo para quem não consegue clicar. */
export function button(label: string, url: string) {
  return `<p style="margin:0 0 14px"><a href="${esc(url)}" style="display:inline-block;background:%%BRAND_COLOR%%;color:%%BRAND_INK%%;text-decoration:none;font-weight:600;font-size:15px;padding:12px 22px;border-radius:8px">${esc(label)}</a></p>
<p style="color:#8a8f98;font-size:12px;word-break:break-all;margin:0 0 16px">Se o botão não abrir, copie este endereço: ${esc(url)}</p>`;
}

/** Identificador do logo embutido no e-mail (cid:). */
export const LOGO_CID = 'logo-marca';

function brandHeader(b: ResolvedBrand, logo: { width: number; height: number } | null) {
  const color = b.primaryColor;
  // Largura e altura fixas: o Outlook ignora max-width.
  const k = logo ? Math.min(180 / logo.width, 40 / logo.height) : 0;
  const mark = logo
    ? `<img src="cid:${LOGO_CID}" alt="${esc(b.displayName)}" width="${Math.round(logo.width * k)}" height="${Math.round(logo.height * k)}" style="vertical-align:middle;border:0">`
    : `<span style="display:inline-block;background:${esc(color)};color:${inkOn(color)};border-radius:7px;width:26px;height:26px;text-align:center;line-height:26px;font-weight:600">${esc(b.displayName.trim().charAt(0).toUpperCase() || 'σ')}</span>`;
  return `<tr><td style="padding:20px 28px;border-bottom:3px solid ${esc(color)}">${mark}
<span style="font-weight:600;font-size:15px;margin-left:8px;vertical-align:middle">${esc(b.displayName)}</span></td></tr>`;
}

function brandFooter(b: ResolvedBrand) {
  const own = b.source === 'condominium';
  const contact = [b.supportEmail && `<a href="mailto:${esc(b.supportEmail)}" style="color:#5f6368">${esc(b.supportEmail)}</a>`, b.supportPhone && esc(b.supportPhone)].filter(Boolean).join(' ou ');
  const org = own && b.condominium ? b.condominium : b.company;
  const data = [org.legalName || org.name, org.document && `CNPJ ${org.document}`, org.addressLine].filter(Boolean).map(esc).join(' · ');
  const small = (html: string) => `<div style="margin-top:6px;font-size:11px;color:#9aa0a6">${html}</div>`;
  return `<tr><td style="padding:14px 28px;border-top:1px solid #eef0f3;color:#8a8f98;font-size:12px">Mensagem automática de ${esc(b.displayName)}${own ? `, enviada por ${esc(b.company.name)}` : ''}. Para deixar de receber, peça ao administrador do sistema.${contact ? ` Dúvidas: ${contact}.` : ''}${
    b.footerText ? small(esc(b.footerText)) : ''
  }${org.document || org.addressLine ? small(data) : ''}${b.showPoweredBy ? '<div style="margin-top:6px;font-size:10px;color:#b0b4ba">powered by SigmaPi</div>' : ''}</td></tr>`;
}

/** Troca as marcações de marca (%%BRAND_*%%) pelos dados do condomínio ou da empresa. */
export function applyBrand(content: string, b: ResolvedBrand, html: boolean, logo: { width: number; height: number } | null = null) {
  // Funções na troca: "$" num nome não pode virar padrão de substituição.
  return content
    .replace('%%BRAND_HEADER%%', () => (html ? brandHeader(b, logo) : ''))
    .replace('%%BRAND_FOOTER%%', () => (html ? brandFooter(b) : ''))
    .replaceAll('%%BRAND_COLOR%%', esc(b.primaryColor))
    .replaceAll('%%BRAND_INK%%', inkOn(b.primaryColor))
    .replaceAll('%%BRAND_NAME%%', () => (html ? esc(b.displayName) : b.displayName));
}

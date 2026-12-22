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

/** Texto legível sobre a cor da marca: branco nas escuras, quase preto nas claras. */
function inkOn(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 165 ? '#111111' : '#ffffff';
}

/** Marca da empresa aplicada aos e-mails (cabeçalho, rodapé e remetente). */
export interface MailBrand {
  productName: string;
  logoUrl?: string | null;
  primaryColor?: string | null;
  supportEmail?: string | null;
  /** Empresa cliente que escolheu mostrar um "powered by SigmaPi" discreto no rodapé. */
  poweredBy: boolean;
}

function brandHeader(b: MailBrand) {
  const color = b.primaryColor || '#257de0';
  // Logos em data URL costumam ser bloqueados pelos leitores de e-mail: só URL https vira imagem.
  const logo = b.logoUrl?.startsWith('https://')
    ? `<img src="${esc(b.logoUrl)}" alt="${esc(b.productName)}" height="28" style="height:28px;max-width:180px;vertical-align:middle;border:0">`
    : `<span style="display:inline-block;background:${esc(color)};color:#fff;border-radius:7px;width:26px;height:26px;text-align:center;line-height:26px;font-weight:600">${esc(b.productName.trim().charAt(0).toUpperCase() || 'σ')}</span>`;
  return `<tr><td style="padding:20px 28px;border-bottom:3px solid ${esc(color)}">${logo}
<span style="font-weight:600;font-size:15px;margin-left:8px;vertical-align:middle">${esc(b.productName)}</span></td></tr>`;
}

function brandFooter(b: MailBrand) {
  const support = b.supportEmail ? ` Dúvidas: <a href="mailto:${esc(b.supportEmail)}" style="color:#5f6368">${esc(b.supportEmail)}</a>.` : '';
  const powered = b.poweredBy ? `<div style="margin-top:6px;font-size:10px;color:#b0b4ba">powered by SigmaPi</div>` : '';
  return `<tr><td style="padding:14px 28px;border-top:1px solid #eef0f3;color:#8a8f98;font-size:12px">Mensagem automática de ${esc(b.productName)}. Para deixar de receber, peça ao administrador do sistema.${support}${powered}</td></tr>`;
}

/** Troca as marcações de marca (%%BRAND_*%%) pelos dados da empresa. */
export function applyBrand(content: string, b: MailBrand, html: boolean) {
  const color = b.primaryColor || '#257de0';
  return content
    .replace('%%BRAND_HEADER%%', html ? brandHeader(b) : '')
    .replace('%%BRAND_FOOTER%%', html ? brandFooter(b) : '')
    .replaceAll('%%BRAND_COLOR%%', esc(color))
    .replaceAll('%%BRAND_INK%%', inkOn(color))
    .replaceAll('%%BRAND_NAME%%', html ? esc(b.productName) : b.productName);
}

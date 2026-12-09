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
<tr><td style="padding:20px 28px;border-bottom:1px solid #eef0f3"><span style="display:inline-block;background:#257de0;color:#fff;border-radius:7px;width:26px;height:26px;text-align:center;line-height:26px;font-weight:600">σ</span>
<span style="font-weight:600;font-size:15px;margin-left:8px;vertical-align:middle">SigmaPi</span></td></tr>
<tr><td style="padding:24px 28px"><h1 style="margin:0 0 6px;font-size:20px">${esc(title)}</h1><p style="margin:0 0 18px;color:#5f6368;font-size:14px">${intro}</p>${body}</td></tr>
<tr><td style="padding:14px 28px;border-top:1px solid #eef0f3;color:#8a8f98;font-size:12px">Mensagem automática do SigmaPi. Para deixar de receber, peça ao administrador do sistema.</td></tr>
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
  return [title, '', ...lines, '', '— SigmaPi'].join('\n');
}

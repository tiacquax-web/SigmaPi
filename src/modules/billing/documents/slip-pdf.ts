import PDFDocument from 'pdfkit';
import { inkOn } from '../../branding/brand.js';
import type { LogoImage } from '../../branding/logo-image.js';
import type { BillingLine } from '../entities/billing.entities.js';
import { BillingDoc, brl, chargedUnit, dateBr, dayBr, daysOf, fillText, isEstimated, measuredUnit, num, periodBr, refBr, SERVICE, swapNote } from './doc-model.js';

const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 28;
const INK = '#1f2430';
const MUTED = '#6b7280';
const LINE = '#e3e6ea';
const SOFT = '#f5f6f8';

type Pdf = InstanceType<typeof PDFDocument>;

/** As fontes padrão do PDF são Latin-1: troca o que não existe nelas em vez de imprimir lixo. */
export function pdfSafe(s: string): string {
  return s
    .normalize('NFC')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/[^\n\u0020-\u007e\u00a1-\u00ff]/gu, '');
}

interface Draw {
  text(s: string, x: number, y: number, o?: { w?: number; size?: number; bold?: boolean; color?: string; align?: 'left' | 'right' | 'center'; lines?: number }): void;
}

function drawer(doc: Pdf): Draw {
  return {
    text(s, x, y, o = {}) {
      const size = o.size ?? 8.5;
      doc.font(o.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(o.color ?? INK);
      const height = (o.lines ?? 1) * size * 1.2 + 0.5;
      doc.text(pdfSafe(s), x, y, { width: o.w, height, align: o.align ?? 'left', ellipsis: true, lineBreak: o.w !== undefined });
    },
  };
}

interface Plan {
  height: number;
  rows: BillingLine['amounts']['breakdown'];
  messageHeight: number;
}

const HEADER = 46;
const INFO = 26;
const ROW = 12;

function plan(doc: Pdf, d: BillingDoc, l: BillingLine, w: number): Plan {
  const t = d.template;
  const rows = t.showBreakdown ? l.amounts.breakdown : [];
  const history = t.showHistory && (d.history.get(l.unitId)?.length ?? 0) > 0;
  const detail = Math.max(rows.length ? 16 + rows.length * ROW : 0, history ? 84 : 0);
  const message = pdfSafe(fillText(t.message, d, l));
  doc.font('Helvetica').fontSize(8);
  const messageHeight = message ? doc.heightOfString(message, { width: w - 16 }) + 12 : 0;
  const notes = (l.meters.some((m) => m.source !== 'leitura') ? 11 : 0) + l.meters.flatMap(swapNote).length * 11;
  return { height: HEADER + INFO + (l.meters.length ? 16 + l.meters.length * ROW : 0) + notes + 6 + detail + 4 + 34 + messageHeight + (t.showBill && d.cycle.bill.total != null ? 13 : 0) + 12, rows, messageHeight };
}

function drawSlip(doc: Pdf, d: BillingDoc, l: BillingLine, p: Plan, x: number, y0: number, w: number, logo: LogoImage | null) {
  const g = drawer(doc);
  const { brand, cycle: c, template: t } = d;
  const primary = brand.primaryColor;
  const cu = chargedUnit(c);
  const mu = measuredUnit(c);
  let y = y0;

  // ---- cabeçalho com a marca
  let tx = x;
  if (logo) {
    const s = Math.min(110 / logo.width, 34 / logo.height);
    doc.image(logo.data, x, y + (34 - logo.height * s) / 2, { width: logo.width * s, height: logo.height * s });
    tx = x + logo.width * s + 10;
  }
  const right = 150;
  g.text(brand.displayName, tx, y + 3, { w: x + w - right - tx - 8, size: 12, bold: true });
  g.text(t.slipTitle, tx, y + 19, { w: x + w - right - tx - 38, color: MUTED });
  g.text(`${SERVICE[c.utility]} · ${refBr(c.reference)}`, x + w - right, y + 3, { w: right, size: 12, bold: true, align: 'right' });
  g.text(`${periodBr(c)} (${daysOf(c)} dias)`, x + w - right - 30, y + 19, { w: right + 30, size: 8, color: MUTED, align: 'right' });
  if (c.bill.nextReading) g.text(`Próxima leitura em ${dayBr(c.bill.nextReading)}`, x + w - right, y + 29, { w: right, size: 7, color: MUTED, align: 'right' });
  doc.rect(x, y + HEADER - 7, w, 2).fill(primary);
  y += HEADER;

  // ---- unidade e condomínio
  const col = w / 3;
  const info: [string, string][] = [
    ['Unidade', l.unit.label],
    ['Condomínio', d.condominium.name],
    ...(t.showResponsible ? ([['Responsável', l.unit.responsibleName || '-']] as [string, string][]) : []),
  ];
  info.forEach(([k, v], i) => {
    g.text(k, x + i * col, y, { w: col - 10, size: 7, color: MUTED });
    g.text(v, x + i * col, y + 9, { w: col - 10, size: 10, bold: true });
  });
  y += INFO;

  // ---- leituras
  if (l.meters.length) {
    const cols = [0, 0.26, 0.42, 0.56, 0.72, 0.86];
    const cw = [0.25, 0.15, 0.13, 0.15, 0.13, 0.14];
    const cells = (v: string[], yy: number, o: { bold?: boolean; color?: string; size?: number }) => v.forEach((s, i) => g.text(s, x + 6 + cols[i] * (w - 12), yy, { w: cw[i] * (w - 12), align: i === 0 ? 'left' : 'right', size: 8, ...o }));
    doc.rect(x, y, w, 14).fill(SOFT);
    cells(['Medidor', 'Leitura anterior', 'Data', 'Leitura atual', 'Data', `Consumo (${mu})`], y + 4, { color: MUTED, size: 7 });
    y += 16;
    for (const m of l.meters) {
      cells([m.code, num(m.initial), dateBr(m.initialAt), num(m.final) + (m.closing?.estimated ? ' *' : ''), m.finalAt ? dateBr(m.finalAt) : 'estimada', num(m.consumption) + (m.source !== 'leitura' ? ' *' : '')], y + 1, {});
      y += ROW;
    }
    for (const note of l.meters.flatMap(swapNote)) {
      g.text(note, x + 6, y + 1, { w: w - 12, size: 7, color: MUTED });
      y += 11;
    }
    if (isEstimated(l)) {
      g.text(l.meters.some((m) => m.source === 'media') ? '* Consumo pela média, por falta de leitura no período. É compensado quando a leitura voltar.' : '* Consumo informado pela administração, por falta de leitura no período.', x + 6, y + 1, { w: w - 12, size: 7, color: MUTED });
      y += 11;
    }
  }
  y += 6;

  // ---- composição do valor e histórico
  const history = t.showHistory ? (d.history.get(l.unitId) ?? []) : [];
  const top = y;
  const leftW = history.length ? w * 0.56 : w;
  if (p.rows.length) {
    g.text('Composição do valor', x + 6, y, { w: leftW - 12, size: 7, color: MUTED });
    y += 12;
    for (const b of p.rows) {
      const q = b.quantity !== null && b.unitPrice !== null ? `${num(b.quantity)} ${cu} x R$ ${b.unitPrice.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}` : '';
      g.text(b.label, x + 6, y, { w: leftW * (q ? 0.42 : 0.72) });
      if (q) g.text(q, x + 6 + leftW * 0.42, y, { w: leftW * 0.34, align: 'right', color: MUTED, size: 8 });
      g.text(brl(b.amount), x + leftW * 0.77, y, { w: leftW * 0.23 - 6, align: 'right' });
      y += ROW;
      doc.moveTo(x + 6, y - 2.5).lineTo(x + leftW - 6, y - 2.5).lineWidth(0.4).strokeColor(LINE).stroke();
    }
    y += 4;
  }
  if (history.length) {
    const hx = p.rows.length ? x + leftW + 10 : x + 6;
    const hw = x + w - 6 - hx;
    const base = top + 70;
    const max = Math.max(...history.map((h) => h.consumption), 0.001);
    const step = Math.min(hw / history.length, 46);
    g.text(`Histórico de consumo (${mu})`, hx, top, { w: hw, size: 7, color: MUTED });
    history.forEach((h, i) => {
      const bh = Math.max((h.consumption / max) * 40, h.consumption > 0 ? 1 : 0);
      const bx = hx + i * step;
      const current = h.reference === c.reference;
      doc.rect(bx + step * 0.18, base - bh, step * 0.64, bh).fillOpacity(current ? 1 : 0.4).fill(primary).fillOpacity(1);
      g.text(num(h.consumption, h.consumption >= 100 ? 0 : 1), bx - 2, base - bh - 8, { w: step + 4, size: 5.8, align: 'center', bold: current });
      g.text(`${h.reference.slice(5)}/${h.reference.slice(2, 4)}`, bx - 2, base + 3, { w: step + 4, size: 5.8, align: 'center', color: MUTED });
    });
    doc.moveTo(hx, base).lineTo(hx + step * history.length, base).lineWidth(0.5).strokeColor(LINE).stroke();
    y = Math.max(y, top + 84);
  }
  y += 4;

  // ---- total
  doc.roundedRect(x, y, w, 30, 4).fill(primary);
  const ink = inkOn(primary);
  g.text(c.dueDate ? `Vencimento ${dayBr(c.dueDate)}` : 'Valor da unidade', x + 12, y + 10.5, { w: w * 0.5, size: 9.5, color: ink });
  g.text(brl(l.total), x + w * 0.5, y + 7.5, { w: w * 0.5 - 12, size: 15, bold: true, align: 'right', color: ink });
  y += 34;

  if (p.messageHeight) {
    doc.font('Helvetica').fontSize(8).fillColor(INK).text(pdfSafe(fillText(t.message, d, l)), x + 8, y + 5, { width: w - 16 });
    y += p.messageHeight;
  }
  if (t.showBill && c.bill.total != null) {
    g.text(`Conta da concessionária: ${brl(c.bill.total)}${c.bill.volume ? ` para ${num(c.bill.volume)} ${cu}` : ''}${c.bill.number ? ` · nº ${c.bill.number}` : ''}`, x + 6, y + 3, { w: w - 12, size: 7, color: MUTED });
    y += 13;
  }
  const org = brand.condominium && brand.source === 'condominium' ? brand.condominium : brand.company;
  const contact = [brand.footerText, org.document && `CNPJ ${org.document}`, brand.supportPhone, brand.supportEmail, brand.showPoweredBy && 'powered by SigmaPi'].filter(Boolean).join(' · ');
  const preview = c.status === 'fechado' ? '' : 'PRÉVIA, sem valor de cobrança';
  g.text([preview, contact].filter(Boolean).join(' · '), x + 6, y + 4, { w: w - 12, size: 6.5, color: preview ? '#b42318' : MUTED, align: 'center' });
}

/** Filipetas em PDF: uma por página ou 2/3 por folha A4 com linha de corte. */
export function slipsPdf(d: BillingDoc, logo: LogoImage | null, perPage: 1 | 2 | 3 = d.template.slipsPerPage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: false, info: { Title: pdfSafe(`${d.template.slipTitle} ${refBr(d.cycle.reference)} - ${d.condominium.name}`), Author: pdfSafe(d.brand.displayName) } });
    const chunks: Buffer[] = [];
    doc.on('data', (b: Buffer) => chunks.push(b));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      const w = A4.w - MARGIN * 2;
      const measure = new PDFDocument({ size: 'A4', margin: 0 });
      const slot = A4.h / perPage;
      const pad = perPage === 1 ? MARGIN + 8 : 12;
      const room = slot - pad * 2;
      const lines = d.lines.filter((x) => !x.unit.common);
      if (!lines.length) doc.addPage();
      let used = perPage as number;
      for (const l of lines) {
        // Folha inteira: letra maior. Dividida: encolhe um pouco para caber; se ainda assim
        // não couber (muitos medidores ou faixas), a filipeta ganha uma folha só dela.
        let k = perPage === 1 ? 1.25 : 1;
        let p = plan(measure, d, l, w / k);
        const limit = perPage === 1 ? 0.4 : 0.78;
        while (p.height * k > room && k > limit) {
          k -= 0.02;
          p = plan(measure, d, l, w / k);
        }
        const alone = perPage > 1 && p.height * k > room;
        if (used >= perPage || (alone && used > 0)) {
          doc.addPage();
          used = 0;
        }
        doc.save().translate(MARGIN, used * slot + pad).scale(k);
        drawSlip(doc, d, l, p, 0, 0, w / k, logo);
        doc.restore();
        used = alone ? perPage : used + 1;
        if (used < perPage) doc.moveTo(0, used * slot).lineTo(A4.w, used * slot).lineWidth(0.5).dash(3, { space: 3 }).strokeColor('#b8bec7').stroke().undash();
      }
      doc.end();
    } catch (e) {
      reject(e as Error);
    }
  });
}

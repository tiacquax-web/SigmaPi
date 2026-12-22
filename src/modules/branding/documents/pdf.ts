import PDFDocument from 'pdfkit';
import { BrandOrg, inkOn, ResolvedBrand } from '../brand.js';
import type { LogoImage } from '../logo-image.js';
import { formatCell, TableDocument } from './document.js';

type Doc = PDFKit.PDFDocument;

const MARGIN = 40;
const HEADER = 78;
const FOOTER = 48;
const INK = '#191919';
const MUTED = '#5f6368';
/** Acima disso o PDF fica impraticável: o Excel leva tudo. */
export const PDF_MAX_ROWS = 5000;

/** As fontes padrão do PDF só têm os caracteres do Windows-1252: o resto vira "?". */
export const pdfText = (s: string) => s.replace(/\u2212/g, '-').replace(/[^\u0009\u000a\u000d\u0020-\u007e\u00a0-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac\u2122]/g, '?');

const contacts = (o: BrandOrg) => [o.phone, o.whatsapp && `WhatsApp ${o.whatsapp}`, o.email, o.website].filter(Boolean).join(' · ');

/** Uma linha só, com reticências se não couber. */
function line(doc: Doc, text: string, x: number, y: number, width: number, align: 'left' | 'right' | 'center' = 'left') {
  doc.text(pdfText(text), x, y, { width, align, height: doc.currentLineHeight() + 1, ellipsis: true, lineBreak: true });
}

function drawHeader(doc: Doc, b: ResolvedBrand, logo: LogoImage | null) {
  const w = doc.page.width - MARGIN * 2;
  let x = MARGIN;
  if (logo) {
    const k = Math.min(130 / logo.width, 38 / logo.height);
    doc.image(logo.data, x, 24 + (38 - logo.height * k) / 2, { width: logo.width * k, height: logo.height * k });
    x += logo.width * k + 12;
  }
  const org = b.source === 'condominium' && b.condominium ? b.condominium : b.company;
  const half = w * 0.55 - (x - MARGIN);
  doc.font('Helvetica-Bold').fontSize(13).fillColor(INK);
  line(doc, b.displayName, x, 28, half);
  doc.font('Helvetica').fontSize(8).fillColor(MUTED);
  line(doc, [org.legalName, org.document && `CNPJ ${org.document}`].filter(Boolean).join(' · '), x, 46, half);
  const right = MARGIN + w * 0.57;
  line(doc, contacts(org), right, 34, w * 0.43, 'right');
  line(doc, org.addressLine ?? '', right, 46, w * 0.43, 'right');
  doc.rect(MARGIN, HEADER - 8, w, 2.5).fill(b.primaryColor);
}

function drawFooter(doc: Doc, b: ResolvedBrand, page: number, pages: number) {
  const w = doc.page.width - MARGIN * 2;
  const y = doc.page.height - FOOTER + 8;
  doc.moveTo(MARGIN, y - 5).lineTo(MARGIN + w, y - 5).lineWidth(0.5).strokeColor('#dddddd').stroke();
  doc.font('Helvetica').fontSize(7.5).fillColor(MUTED);
  const by = b.source === 'condominium' ? `Emitido por ${b.company.name}` : '';
  const support = [b.supportEmail, b.supportPhone].filter(Boolean).join(' · ');
  line(doc, b.footerText || [by, support && `Dúvidas: ${support}`].filter(Boolean).join(' · '), MARGIN, y, w - 90);
  line(doc, `Página ${page} de ${pages}`, MARGIN + w - 88, y, 88, 'right');
  if (b.footerText) line(doc, [by, support].filter(Boolean).join(' · '), MARGIN, y + 11, w - 90);
  if (b.showPoweredBy) line(doc, 'powered by SigmaPi', MARGIN + w - 88, y + 11, 88, 'right');
}

/**
 * PDF A4 com cabeçalho e rodapé da marca em todas as páginas. `draw` escreve só o miolo,
 * a partir de doc.x/doc.y; as margens já deixam livre o espaço do cabeçalho e do rodapé.
 */
export async function brandedPdf(b: ResolvedBrand, logo: LogoImage | null, title: string, draw: (doc: Doc) => void, landscape = false): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    layout: landscape ? 'landscape' : 'portrait',
    margins: { top: HEADER + 8, bottom: FOOTER, left: MARGIN, right: MARGIN },
    bufferPages: true,
    info: { Title: title, Author: b.displayName },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  draw(doc);
  const { start, count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(start + i);
    // Sem margem embaixo o texto do rodapé não abre página nova.
    doc.page.margins.bottom = 0;
    drawHeader(doc, b, logo);
    drawFooter(doc, b, i + 1, count);
  }
  doc.end();
  return done;
}

export function tablePdf(d: TableDocument, b: ResolvedBrand, logo: LogoImage | null): Promise<Buffer> {
  return brandedPdf(b, logo, d.title, (doc) => drawTable(doc, d, b), d.landscape ?? d.columns.length > 6);
}

function drawTable(doc: Doc, d: TableDocument, b: ResolvedBrand) {
  const w = doc.page.width - MARGIN * 2;
  const bottom = doc.page.height - FOOTER - 4;
  doc.font('Helvetica-Bold').fontSize(16).fillColor(INK).text(pdfText(d.title), MARGIN, doc.y, { width: w });
  if (d.subtitle) doc.moveDown(0.2).font('Helvetica').fontSize(9.5).fillColor(MUTED).text(pdfText(d.subtitle), { width: w });
  let y = doc.y + 10;

  const kpis = d.kpis ?? [];
  for (let i = 0; i < kpis.length; i += 4) {
    const row = kpis.slice(i, i + 4);
    const kw = (w - 8 * (row.length - 1)) / row.length;
    row.forEach((k, j) => {
      const x = MARGIN + j * (kw + 8);
      doc.roundedRect(x, y, kw, 40, 5).fill('#f4f5f7');
      doc.rect(x, y + 6, 3, 28).fill(b.secondaryColor);
      doc.font('Helvetica').fontSize(8).fillColor(MUTED);
      line(doc, k.label, x + 9, y + 8, kw - 18);
      doc.font('Helvetica-Bold').fontSize(13).fillColor(INK);
      line(doc, k.value, x + 9, y + 20, kw - 18);
    });
    y += 48;
  }

  const sum = d.columns.reduce((s, c) => s + (c.weight ?? 1), 0);
  const widths = d.columns.map((c) => (w * (c.weight ?? 1)) / sum);
  const size = d.columns.length > 9 ? 7 : 8;
  const cells = (values: string[], top: number) => {
    let x = MARGIN;
    values.forEach((v, i) => {
      line(doc, v, x + 4, top, widths[i] - 8, d.columns[i].type === 'number' ? 'right' : 'left');
      x += widths[i];
    });
  };
  const head = () => {
    doc.rect(MARGIN, y, w, 18).fill(b.primaryColor);
    doc.font('Helvetica-Bold').fontSize(size).fillColor(inkOn(b.primaryColor));
    cells(d.columns.map((c) => c.label), y + 5.5);
    y += 18;
  };
  const ensure = (h: number, repeatHead = true) => {
    if (y + h <= bottom) return;
    doc.addPage();
    y = doc.page.margins.top;
    if (repeatHead) head();
  };

  if (y + 40 > bottom) ensure(40, false);
  head();
  const rows = d.rows.slice(0, PDF_MAX_ROWS);
  rows.forEach((r, i) => {
    ensure(16);
    if (i % 2) doc.rect(MARGIN, y, w, 16).fill('#f8f9fb');
    doc.font('Helvetica').fontSize(size).fillColor(INK);
    cells(d.columns.map((c) => formatCell(r[c.key], c, true)), y + 4.5);
    y += 16;
  });
  const notes = [
    !rows.length && 'Sem dados no período.',
    d.rows.length > rows.length && `Mostrando as primeiras ${formatCell(rows.length, { type: 'number' })} de ${formatCell(d.rows.length, { type: 'number' })} linhas. A versão em Excel traz todas.`,
    d.note,
  ].filter((n): n is string => !!n);
  for (const n of notes) {
    doc.font('Helvetica').fontSize(8.5);
    const h = doc.heightOfString(pdfText(n), { width: w }) + 8;
    ensure(h, false);
    doc.fillColor(MUTED).text(pdfText(n), MARGIN, y + 8, { width: w });
    y += h;
  }
}

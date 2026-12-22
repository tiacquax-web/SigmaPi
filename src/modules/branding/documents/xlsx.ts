import { crc32, deflateRawSync } from 'zlib';
import { APP_TIMEZONE } from '../../../common/utils/timezone.js';
import { inkOn, ResolvedBrand } from '../brand.js';
import type { LogoImage } from '../logo-image.js';
import { DocColumn, TableDocument } from './document.js';

/** Excel (.xlsx) com a marca, escrito à mão: é um zip de XMLs e não vale uma dependência a mais. */

const x = (s: unknown) =>
  String(s ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

/** Data do Excel: dias desde 1899-12-30, no horário local da empresa. */
export function excelDate(v: string | Date): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: APP_TIMEZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(new Date(v))
      .map((q) => [q.type, Number(q.value)]),
  );
  return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Date.UTC(1899, 11, 30)) / 86_400_000;
}

function zip(files: [string, string | Buffer][]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const raw = Buffer.from(content as string);
    const data = deflateRawSync(raw);
    const n = Buffer.from(name);
    // Campos comuns ao cabeçalho local e ao diretório central (UTF-8, deflate, 1980-01-01).
    const meta = Buffer.alloc(26);
    meta.writeUInt16LE(20, 0);
    meta.writeUInt16LE(0x0800, 2);
    meta.writeUInt16LE(8, 4);
    meta.writeUInt16LE(0x21, 8);
    meta.writeUInt32LE(crc32(raw), 10);
    meta.writeUInt32LE(data.length, 14);
    meta.writeUInt32LE(raw.length, 18);
    meta.writeUInt16LE(n.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), meta, n, data);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), meta, tail, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

// Índices em cellXfs (styles.xml)
const S = { title: 1, muted: 2, head: 3, datetime: 4, date: 5, kpi: 6, number: 7 } as const;

function styles(b: ResolvedBrand, digits: number[]) {
  const argb = (hex: string) => `FF${hex.slice(1).toUpperCase()}`;
  const fmts = digits.map((d, i) => `<numFmt numFmtId="${170 + i}" formatCode="#,##0${d ? `.${'0'.repeat(d)}` : ''}"/>`).join('');
  const font = (size: number, color: string, bold = false) => `<font>${bold ? '<b/>' : ''}<sz val="${size}"/><color rgb="${color}"/><name val="Calibri"/></font>`;
  const xf = (font_: number, extra = '', fill = 0, fmt = 0) => `<xf numFmtId="${fmt}" fontId="${font_}" fillId="${fill}" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"${extra ? ' applyAlignment="1"' : ''}>${extra}</xf>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="${digits.length + 2}"><numFmt numFmtId="164" formatCode="dd/mm/yyyy\\ hh:mm"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/>${fmts}</numFmts><fonts count="5">${font(11, 'FF191919')}${font(15, 'FF191919', true)}${font(10, 'FF5F6368')}${font(11, argb(inkOn(b.primaryColor)), true)}${font(11, 'FF191919', true)}</fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="${argb(b.primaryColor)}"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="${7 + digits.length}">${xf(0)}${xf(1)}${xf(2)}${xf(3, '<alignment vertical="center"/>', 2)}${xf(0, '<alignment horizontal="left"/>', 0, 164)}${xf(0, '<alignment horizontal="left"/>', 0, 165)}${xf(4)}${digits.map((_, i) => xf(0, '', 0, 170 + i)).join('')}</cellXfs></styleSheet>`;
}

export function tableXlsx(d: TableDocument, b: ResolvedBrand, logo: LogoImage | null): Buffer {
  const digits = [...new Set(d.columns.filter((c) => c.type === 'number').map((c) => c.digits ?? 2))];
  const rows: string[] = [];
  let n = 0;
  const str = (col: number, v: unknown, s = 0) => `<c r="${colName(col)}${n}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
  const add = (cells: string, height?: number) => rows.push(`<row r="${n}"${height ? ` ht="${height}" customHeight="1"` : ''}>${cells}</row>`);
  const next = () => ++n;

  if (logo) {
    next();
    add('', 48);
  }
  const org = b.source === 'condominium' && b.condominium ? b.condominium : b.company;
  const header: [string, number][] = [
    [b.displayName, S.kpi],
    [[org.legalName, org.document && `CNPJ ${org.document}`, org.phone, org.email].filter(Boolean).join(' · '), S.muted],
    [d.title, S.title],
    [d.subtitle ?? '', S.muted],
  ];
  for (const [text, style] of header) {
    if (!text) continue;
    next();
    add(str(0, text, style), style === S.title ? 24 : undefined);
  }
  for (const k of d.kpis ?? []) {
    next();
    add(str(0, `${k.label}: ${k.value}`, S.kpi));
  }
  next();
  next();
  add(d.columns.map((c, i) => str(i, c.label, S.head)).join(''), 20);
  const headRow = n;

  const cell = (v: unknown, c: DocColumn, i: number): string => {
    if (v === null || v === undefined || v === '') return '';
    const ref = `r="${colName(i)}${n}"`;
    if (c.type === 'number' && Number.isFinite(Number(v))) return `<c ${ref} s="${S.number + digits.indexOf(c.digits ?? 2)}"><v>${Number(v)}</v></c>`;
    if (c.type === 'datetime' || c.type === 'date') return `<c ${ref} s="${S[c.type]}"><v>${c.type === 'date' ? Math.floor(excelDate(v as Date)) : excelDate(v as Date)}</v></c>`;
    return str(i, typeof v === 'boolean' ? (v ? 'Sim' : 'Não') : v);
  };
  for (const r of d.rows) {
    next();
    add(d.columns.map((c, i) => cell(r[c.key], c, i)).join(''));
  }
  const lastRow = n;
  for (const text of [d.note, b.footerText, b.source === 'condominium' ? `Emitido por ${b.company.name}` : null]) {
    if (!text) continue;
    next();
    if (n === lastRow + 1) next();
    add(str(0, text, S.muted));
  }

  const cols = d.columns.map((c, i) => {
    const sample = d.rows.slice(0, 300).map((r) => (c.type === 'datetime' ? 16 : c.type === 'date' ? 10 : String(r[c.key] ?? '').length));
    return `<col min="${i + 1}" max="${i + 1}" width="${Math.min(45, Math.max(10, c.label.length + 4, ...sample.map((s) => s + 2)))}" customWidth="1"/>`;
  });
  const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const xml = (s: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${s}`;
  const rels = (list: [string, string][]) => xml(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([t, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${t}" Target="${target}"/>`).join('')}</Relationships>`);

  const files: [string, string | Buffer][] = [
    ['[Content_Types].xml', xml(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${logo ? '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' : ''}</Types>`)],
    ['_rels/.rels', rels([['officeDocument', 'xl/workbook.xml']])],
    ['xl/workbook.xml', xml(`<workbook ${NS}><sheets><sheet name="${x(d.title.replace(/[\\/*?:[\]']/g, ' ').slice(0, 31).trim() || 'Relatório')}" sheetId="1" r:id="rId1"/></sheets></workbook>`)],
    ['xl/_rels/workbook.xml.rels', rels([['worksheet', 'worksheets/sheet1.xml'], ['styles', 'styles.xml']])],
    ['xl/styles.xml', styles(b, digits)],
    [
      'xl/worksheets/sheet1.xml',
      xml(
        `<worksheet ${NS}><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="${headRow}" topLeftCell="A${headRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols.join('')}</cols><sheetData>${rows.join('')}</sheetData>${d.rows.length ? `<autoFilter ref="A${headRow}:${colName(d.columns.length - 1)}${lastRow}"/>` : ''}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/>${logo ? '<drawing r:id="rId1"/>' : ''}</worksheet>`,
      ),
    ],
  ];
  if (logo) {
    // Logo em até 150×56 px; o Excel mede em EMU (9525 por pixel).
    const k = Math.min(150 / logo.width, 56 / logo.height);
    const [cx, cy] = [Math.round(logo.width * k * 9525), Math.round(logo.height * k * 9525)];
    files.push(
      ['xl/worksheets/_rels/sheet1.xml.rels', rels([['drawing', '../drawings/drawing1.xml']])],
      ['xl/drawings/_rels/drawing1.xml.rels', rels([['image', `../media/logo.${logo.format}`]])],
      ['xl/drawings/drawing1.xml', xml(`<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>38100</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>38100</xdr:rowOff></xdr:from><xdr:ext cx="${cx}" cy="${cy}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="${REL}" r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`)],
      [`xl/media/logo.${logo.format}`, logo.data],
    );
  }
  return zip(files);
}

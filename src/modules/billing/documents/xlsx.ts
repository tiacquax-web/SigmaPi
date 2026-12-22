import { deflateRawSync } from 'zlib';

/** Gerador de Excel (.xlsx) com várias abas, fórmulas de soma, cores e logo, sem biblioteca. */
export type CellStyle = 'text' | 'title' | 'muted' | 'header' | 'money' | 'number' | 'total' | 'totalMoney' | 'totalNumber' | 'price' | 'plain' | 'decimal';
export interface Cell {
  value: string | number | null;
  style?: CellStyle;
  /** Fórmula (sem "="); `value` é o resultado já calculado, para quem abre sem recalcular. */
  formula?: string;
}
export interface Sheet {
  name: string;
  widths: number[];
  rows: (Cell | null)[][];
  /** Linhas congeladas no topo. */
  freeze?: number;
  /** Intervalo com filtro, ex.: A5:H40. */
  filter?: string;
  landscape?: boolean;
  /** Logo no canto da primeira linha. */
  logo?: boolean;
}
export interface XlsxImage {
  data: Buffer;
  format: 'png' | 'jpeg';
  width: number;
  height: number;
}

const STYLES: CellStyle[] = ['text', 'title', 'muted', 'header', 'money', 'number', 'total', 'totalMoney', 'totalNumber', 'price', 'plain', 'decimal'];

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(b: Buffer) {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zip(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const body = deflateRawSync(f.data);
    const h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0);
    h.writeUInt16LE(0x0800, 2);
    h.writeUInt16LE(8, 4);
    h.writeUInt16LE(0, 6);
    h.writeUInt16LE(0x5c21, 8); // data fixa
    h.writeUInt32LE(crc32(f.data), 10);
    h.writeUInt32LE(body.length, 14);
    h.writeUInt32LE(f.data.length, 18);
    h.writeUInt16LE(name.length, 22);
    parts.push(Buffer.from('504b0304', 'hex'), h, name, body);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from('504b01021400', 'hex'), h, tail, name);
    offset += 30 + name.length + body.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

const x = (s: unknown) =>
  String(s)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function colName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function sheetXml(s: Sheet, active: boolean) {
  const rows = s.rows.map((r, i) => {
    const cells = r.map((c, j) => {
      if (!c) return '';
      const at = `r="${colName(j)}${i + 1}" s="${STYLES.indexOf(c.style ?? 'text')}"`;
      if (c.formula) return `<c ${at}><f>${x(c.formula)}</f><v>${c.value ?? 0}</v></c>`;
      if (c.value === null || c.value === '') return `<c ${at}/>`;
      if (typeof c.value === 'number') return `<c ${at}><v>${c.value}</v></c>`;
      return `<c ${at} t="inlineStr"><is><t xml:space="preserve">${x(c.value)}</t></is></c>`;
    });
    return `<row r="${i + 1}"${i === 0 && s.logo ? ' ht="44" customHeight="1"' : ''}>${cells.join('')}</row>`;
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0"${active ? ' tabSelected="1"' : ''} workbookViewId="0">${s.freeze ? `<pane ySplit="${s.freeze}" topLeftCell="A${s.freeze + 1}" activePane="bottomLeft" state="frozen"/>` : ''}</sheetView></sheetViews><cols>${s.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.join('')}</sheetData>${s.filter ? `<autoFilter ref="${s.filter}"/>` : ''}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${s.landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>${s.logo ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
}

function stylesXml(primary: string, ink: string) {
  const argb = (h: string) => `FF${h.replace('#', '').toUpperCase()}`;
  const xf = (num: number, font: number, fill: number, border: number, align = '') => `<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${align ? ` applyAlignment="1"><alignment ${align}/></xf>` : '/>'}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;R$&quot;\\ #,##0.00;[Red]\\-&quot;R$&quot;\\ #,##0.00"/><numFmt numFmtId="165" formatCode="#,##0.000"/><numFmt numFmtId="166" formatCode="&quot;R$&quot;\\ #,##0.0000"/></numFmts><fonts count="5"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="15"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF6B7280"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="${argb(ink)}"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="${argb(primary)}"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF3F4F6"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFE5E7EB"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${STYLES.length}">${[
    xf(0, 0, 0, 1, 'horizontal="left" indent="1"'), xf(0, 1, 0, 0, 'vertical="center"'), xf(0, 2, 0, 0), xf(0, 3, 2, 0, 'vertical="center" wrapText="1" indent="1" horizontal="left"'), xf(164, 0, 0, 1), xf(165, 0, 0, 1), xf(0, 4, 3, 0, 'horizontal="left" indent="1"'), xf(164, 4, 3, 0), xf(165, 4, 3, 0), xf(166, 0, 0, 1), xf(0, 0, 0, 0), xf(4, 0, 0, 0),
  ].join('')}</cellXfs></styleSheet>`;
}

export function buildXlsx(sheets: Sheet[], theme: { primary: string; ink: string; logo?: XlsxImage | null }): Buffer {
  const logo = theme.logo ?? null;
  const list = sheets.map((s) => ({ ...s, logo: !!s.logo && !!logo, name: s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) }));
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const files: { name: string; data: Buffer }[] = [];
  const put = (name: string, data: string | Buffer) => files.push({ name, data: Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8') });
  const drawings = list.map((s, i) => (s.logo ? i + 1 : 0)).filter(Boolean);

  put('[Content_Types].xml', `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${list.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}${drawings.map((n) => `<Override PartName="/xl/drawings/drawing${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join('')}</Types>`);
  put('_rels/.rels', `${head}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  const filters = list.map((s, i) => (s.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${x(s.name.replace(/'/g, "''"))}'!${s.filter.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}</definedName>` : '')).join('');
  put('xl/workbook.xml', `${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets>${list.map((s, i) => `<sheet name="${x(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${filters ? `<definedNames>${filters}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
  put('xl/_rels/workbook.xml.rels', `${head}<Relationships xmlns="${PKG}">${list.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${list.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
  put('xl/styles.xml', stylesXml(theme.primary, theme.ink));
  list.forEach((s, i) => {
    put(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s, i === 0));
    if (!s.logo || !logo) return;
    const scale = Math.min(150 / logo.width, 46 / logo.height);
    const emu = (px: number) => Math.round(px * scale * 9525);
    put(`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, `${head}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing${i + 1}.xml"/></Relationships>`);
    put(`xl/drawings/_rels/drawing${i + 1}.xml.rels`, `${head}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/image" Target="../media/logo.${logo.format}"/></Relationships>`);
    put(`xl/drawings/drawing${i + 1}.xml`, `${head}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>38100</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>50800</xdr:rowOff></xdr:from><xdr:ext cx="${emu(logo.width)}" cy="${emu(logo.height)}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="${REL}" r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(logo.width)}" cy="${emu(logo.height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`);
  });
  if (logo && drawings.length) put(`xl/media/logo.${logo.format}`, logo.data);
  return zip(files);
}

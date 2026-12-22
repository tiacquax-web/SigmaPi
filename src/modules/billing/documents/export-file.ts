import type { BillingLine, ExportColumn, ExportColumnDef } from '../entities/billing.entities.js';
import { BillingDoc, dateBr, dayBr, fillText, refBr, SERVICE } from './doc-model.js';
import { buildXlsx, Cell, CellStyle } from './xlsx.js';

const NUMERIC: ExportColumn[] = ['leitura_inicial', 'leitura_final', 'consumo', 'valor_consumo', 'valor_diferenca', 'taxa', 'ajuste', 'valor'];
const VOLUME: ExportColumn[] = ['leitura_inicial', 'leitura_final', 'consumo'];
/** Completados com zero à esquerda na posição fixa, como os números. */
const DIGITS: ExportColumn[] = [...NUMERIC, 'mes', 'ano'];

function value(d: BillingDoc, l: BillingLine, c: ExportColumnDef): string | number | null {
  const one = l.meters.length === 1 ? l.meters[0] : null;
  const [year, month] = d.cycle.reference.split('-');
  switch (c.key) {
    case 'referencia': return refBr(d.cycle.reference);
    case 'mes': return month;
    case 'ano': return year;
    case 'servico': return SERVICE[d.cycle.utility];
    case 'codigo_condominio': return d.condominium.externalCode;
    case 'condominio': return d.condominium.name;
    case 'bloco': return l.unit.block;
    case 'unidade': return l.unit.number;
    case 'codigo_unidade': return l.unit.externalCode;
    case 'responsavel': return l.unit.responsibleName;
    case 'medidor': return l.meters.map((m) => m.code).join(' ');
    // Unidade com mais de um medidor não tem uma leitura única.
    case 'leitura_inicial': return one?.initial ?? null;
    case 'leitura_final': return one?.final ?? null;
    case 'data_leitura_inicial': return one?.initialAt ? dateBr(one.initialAt) : null;
    case 'data_leitura_final': return one?.finalAt ? dateBr(one.finalAt) : null;
    case 'consumo': return l.consumption;
    case 'valor_consumo': return l.amounts.consumption;
    case 'valor_diferenca': return l.amounts.difference;
    case 'taxa': return l.amounts.fee;
    case 'ajuste': return l.amounts.adjustment;
    case 'valor': return l.total;
    case 'vencimento': return dayBr(d.cycle.dueDate);
    case 'descricao': return fillText(d.template.exportDescription, d, l);
    case 'texto': return fillText(c.text ?? '', d, l);
  }
}

const clean = (s: string) => s.replace(/[\r\n\t]+/g, ' ').trim();
const columnTitle = (c: ExportColumnDef) => c.title?.trim() || (c.key === 'texto' ? '' : c.key);

/** Linhas do arquivo já formatadas (no Excel, os números continuam números). */
export function exportRows(d: BillingDoc): (string | number | null)[][] {
  const t = d.template;
  const fixed = t.exportFormat === 'fixo';
  const cell = (l: BillingLine, c: ExportColumnDef): string | number | null => {
    const raw = value(d, l, c);
    let s: string;
    if (typeof raw === 'number') {
      const digits = VOLUME.includes(c.key) ? t.exportVolumeDigits : 2;
      // "centavos": sem separador decimal (R$ 12,34 vira 1234), comum em arquivo de posição fixa.
      if (t.exportDecimal === 'centavos') s = String(Math.round(raw * 10 ** digits));
      else if (t.exportFormat === 'xlsx') return Number(raw.toFixed(digits));
      else s = raw.toFixed(digits).replace('.', t.exportDecimal);
      if (t.exportFormat === 'xlsx') return Number(s);
    } else s = clean(raw ?? '');
    if (!fixed) return s;
    if (!DIGITS.includes(c.key)) return s.slice(0, c.width).padEnd(c.width, ' ');
    if (s.length > c.width) throw new RangeError(`O valor ${s} não cabe na coluna "${columnTitle(c)}" (${c.width} posições). Aumente a largura no modelo do arquivo.`);
    return s.startsWith('-') ? `-${s.slice(1).padStart(c.width - 1, '0')}` : s.padStart(c.width, '0');
  };
  const rows = d.lines.filter((l) => !l.unit.common).map((l) => t.exportColumns.map((c) => cell(l, c)));
  if (fixed) return rows;
  return [...t.exportIntro.map((r) => r.map(clean)), ...(t.exportHeader ? [t.exportColumns.map(columnTitle)] : []), ...rows];
}

export interface ExportFile {
  content: Buffer;
  extension: 'csv' | 'txt' | 'xlsx';
  contentType: string;
}

/** Arquivo para importar no sistema da administradora: colunas, ordem e formato vêm do modelo. */
export function exportFile(d: BillingDoc): ExportFile {
  const t = d.template;
  const rows = exportRows(d);
  if (t.exportFormat === 'xlsx') return { content: toXlsx(d, rows), extension: 'xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

  const fixed = t.exportFormat === 'fixo';
  const sep = t.exportSeparator === 'tab' ? '\t' : t.exportSeparator;
  const first = t.exportIntro.length + (t.exportHeader ? 1 : 0);
  const quote = (s: string, i: number, j: number) => {
    const c = t.exportColumns[j];
    // Texto que vem do cadastro e começa com sinal de fórmula não pode ser executado pelo Excel.
    const typed = i < first || NUMERIC.includes(c.key) || (c.key === 'texto' && !c.text?.startsWith('{'));
    const safe = !typed && /^[=+\-@]/.test(s) ? `'${s}` : s;
    return safe.includes(sep) || safe.includes('"') ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const text = rows.map((r, i) => (fixed ? r.join('') : r.map((v, j) => quote(String(v ?? ''), i, j)).join(sep))).join('\r\n') + '\r\n';
  const csv = t.exportFormat === 'csv';
  const type = csv ? 'text/csv' : 'text/plain';
  const extension = csv ? 'csv' : 'txt';
  // TXT em Latin-1, que os sistemas de condomínio mais antigos esperam.
  if (t.exportEncoding === 'latin1' || (t.exportEncoding === 'auto' && !csv)) {
    return { content: Buffer.from(text.replace(/[^\u0000-\u00ff]/g, '?'), 'latin1'), extension, contentType: `${type}; charset=iso-8859-1` };
  }
  return { content: Buffer.from((t.exportEncoding === 'auto' ? '\ufeff' : '') + text, 'utf8'), extension, contentType: `${type}; charset=utf-8` };
}

/** Uma aba simples, sem cores nem logo: é um arquivo para outro sistema ler. */
function toXlsx(d: BillingDoc, rows: (string | number | null)[][]): Buffer {
  const t = d.template;
  const style = (k: ExportColumn): CellStyle => (t.exportDecimal === 'centavos' || !NUMERIC.includes(k) || (VOLUME.includes(k) && t.exportVolumeDigits < 3) ? 'plain' : VOLUME.includes(k) ? 'number' : 'decimal');
  const cells = rows.map((r) => r.map((value, j): Cell => ({ value, style: typeof value === 'number' ? style(t.exportColumns[j].key) : 'plain' })));
  const widths = t.exportColumns.map((c, j) => Math.min(50, Math.max(10, ...rows.slice(t.exportIntro.length).map((r) => String(r[j] ?? '').length + 2))));
  return buildXlsx([{ name: 'Dados', widths, rows: cells }], { primary: d.brand.primaryColor, ink: '#000000' });
}

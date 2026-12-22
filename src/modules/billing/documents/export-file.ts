import type { BillingLine, ExportColumn } from '../entities/billing.entities.js';
import { BillingDoc, dayBr, fillText, refBr } from './doc-model.js';

const NUMERIC: ExportColumn[] = ['leitura_inicial', 'leitura_final', 'consumo', 'valor_consumo', 'valor_diferenca', 'taxa', 'ajuste', 'valor'];
const VOLUME: ExportColumn[] = ['leitura_inicial', 'leitura_final', 'consumo'];

function value(d: BillingDoc, l: BillingLine, k: ExportColumn): string | number | null {
  const one = l.meters.length === 1 ? l.meters[0] : null;
  switch (k) {
    case 'referencia': return refBr(d.cycle.reference);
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
    case 'consumo': return l.consumption;
    case 'valor_consumo': return l.amounts.consumption;
    case 'valor_diferenca': return l.amounts.difference;
    case 'taxa': return l.amounts.fee;
    case 'ajuste': return l.amounts.adjustment;
    case 'valor': return l.total;
    case 'vencimento': return dayBr(d.cycle.dueDate);
    case 'descricao': return fillText(d.template.exportDescription, d, l);
  }
}

/** Arquivo para importar no sistema da administradora: colunas, ordem e formato vêm do modelo. */
export function exportFile(d: BillingDoc): { content: Buffer; extension: 'csv' | 'txt'; contentType: string } {
  const t = d.template;
  const fixed = t.exportFormat === 'fixo';
  const sep = t.exportSeparator === 'tab' ? '\t' : t.exportSeparator;
  const number = (v: number, k: ExportColumn) => {
    const digits = VOLUME.includes(k) ? 3 : 2;
    // "centavos": sem separador decimal (R$ 12,34 vira 1234), comum em arquivo de posição fixa.
    if (t.exportDecimal === 'centavos') return String(Math.round(v * 10 ** digits));
    return v.toFixed(digits).replace('.', t.exportDecimal);
  };
  const clean = (s: string) => s.replace(/[\r\n\t]+/g, ' ').trim();
  const cell = (l: BillingLine, c: { key: ExportColumn; width: number }) => {
    const raw = value(d, l, c.key);
    const isNumber = NUMERIC.includes(c.key);
    const s = raw === null || raw === undefined ? '' : typeof raw === 'number' ? number(raw, c.key) : clean(raw);
    if (fixed) {
      if (!isNumber) return s.slice(0, c.width).padEnd(c.width, ' ');
      if (s.length > c.width) throw new RangeError(`O valor ${s} não cabe na coluna "${c.key}" (${c.width} posições). Aumente a largura no modelo do arquivo.`);
      return s.startsWith('-') ? `-${s.slice(1).padStart(c.width - 1, '0')}` : s.padStart(c.width, '0');
    }
    // Texto que começa com sinal de fórmula não pode ser executado pelo Excel.
    const safe = !isNumber && /^[=+\-@]/.test(s) ? `'${s}` : s;
    return safe.includes(sep) || safe.includes('"') ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const rows = d.lines.filter((l) => !l.unit.common).map((l) => t.exportColumns.map((c) => cell(l, c)).join(fixed ? '' : sep));
  if (t.exportHeader && !fixed) rows.unshift(t.exportColumns.map((c) => c.key).join(sep));
  const text = rows.join('\r\n') + '\r\n';
  if (t.exportFormat === 'csv') return { content: Buffer.from('\ufeff' + text, 'utf8'), extension: 'csv', contentType: 'text/csv; charset=utf-8' };
  // TXT em Latin-1, que os sistemas de condomínio mais antigos esperam.
  return { content: Buffer.from(text.replace(/[^\u0000-\u00ff]/g, '?'), 'latin1'), extension: 'txt', contentType: 'text/plain; charset=iso-8859-1' };
}

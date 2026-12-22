import { APP_TIMEZONE } from '../../../common/utils/timezone.js';

export type CellValue = string | number | Date | boolean | null | undefined;

export interface DocColumn {
  key: string;
  label: string;
  /** Padrão: texto. */
  type?: 'text' | 'number' | 'datetime' | 'date';
  /** Casas decimais (número). Padrão: 2. */
  digits?: number;
  /** Largura relativa às outras colunas. Padrão: 1. */
  weight?: number;
}

/** Relatório em tabela: o mesmo conteúdo vira PDF ou Excel com a marca. */
export interface TableDocument {
  title: string;
  subtitle?: string;
  kpis?: { label: string; value: string }[];
  columns: DocColumn[];
  rows: Record<string, unknown>[];
  /** Observação no fim do documento. */
  note?: string;
  /** PDF deitado (padrão com mais de 6 colunas). */
  landscape?: boolean;
}

/** `fixed`: sempre com todas as casas decimais, para alinhar numa coluna. */
export function formatCell(v: unknown, c: Pick<DocColumn, 'type' | 'digits'>, fixed = false): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  if (c.type === 'number') return new Intl.NumberFormat('pt-BR', { minimumFractionDigits: fixed ? (c.digits ?? 2) : 0, maximumFractionDigits: c.digits ?? 2 }).format(Number(v));
  if (c.type === 'datetime') return new Date(v as string | Date).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: APP_TIMEZONE });
  if (c.type === 'date') return new Date(v as string | Date).toLocaleDateString('pt-BR', { timeZone: APP_TIMEZONE });
  return String(v);
}

/** Nome de arquivo sem acentos nem símbolos. */
export function fileSlug(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'relatorio';
}

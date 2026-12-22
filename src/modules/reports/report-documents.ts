import { DocColumn, formatCell, TableDocument } from '../branding/documents/document.js';

export type ReportKind = 'consumo' | 'reservatorios' | 'alertas';

const COLUMNS: Record<ReportKind, { title: string; columns: DocColumn[] }> = {
  consumo: {
    title: 'Relatório de consumo',
    columns: [
      { key: 'medidor', label: 'Medidor', weight: 1.2 },
      { key: 'nome', label: 'Nome', weight: 1.8 },
      { key: 'unidade_consumidora', label: 'Unidade', weight: 1.2 },
      { key: 'grupo', label: 'Grupo', weight: 1.4 },
      { key: 'periodo', label: 'Período', type: 'datetime', weight: 1.1 },
      { key: 'consumo', label: 'Consumo', type: 'number', digits: 3 },
      { key: 'leitura', label: 'Leitura', type: 'number', digits: 3 },
      { key: 'unidade', label: 'Un.', weight: 0.5 },
    ],
  },
  reservatorios: {
    title: 'Níveis dos reservatórios',
    columns: [
      { key: 'reservatorio', label: 'Reservatório', weight: 1.8 },
      { key: 'grupo', label: 'Grupo', weight: 1.4 },
      { key: 'periodo', label: 'Período', type: 'datetime', weight: 1.1 },
      { key: 'nivel_min_pct', label: 'Nível mín. %', type: 'number', digits: 1 },
      { key: 'nivel_medio_pct', label: 'Nível médio %', type: 'number', digits: 1 },
      { key: 'nivel_max_pct', label: 'Nível máx. %', type: 'number', digits: 1 },
      { key: 'abaixo_do_minimo', label: 'Abaixo do mínimo' },
    ],
  },
  alertas: {
    title: 'Resumo de alertas',
    columns: [
      { key: 'regra', label: 'Regra', weight: 2.5 },
      { key: 'severidade', label: 'Severidade' },
      { key: 'status', label: 'Situação' },
      { key: 'quantidade', label: 'Quantidade', type: 'number', digits: 0 },
      { key: 'duracao_media_min', label: 'Duração média (min)', type: 'number', digits: 1, weight: 1.2 },
    ],
  },
};

const WORDS: Record<string, string> = { critical: 'Crítico', warning: 'Atenção', info: 'Informativo', open: 'Em aberto', acknowledged: 'Reconhecido', resolved: 'Resolvido', m3: 'm³' };
const translated = new Set(['severidade', 'status', 'unidade']);

export function reportDocument(kind: ReportKind, data: { period: { from: Date; to: Date }; rows: Record<string, unknown>[] }, group?: string): TableDocument {
  const at = (d: Date) => formatCell(d, { type: 'datetime' });
  return {
    ...COLUMNS[kind],
    subtitle: [group, `${at(data.period.from)} a ${at(data.period.to)}`].filter(Boolean).join(' · '),
    rows: data.rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, translated.has(k) ? (WORDS[String(v)] ?? v) : v]))),
  };
}

/** Comparativo: as colunas dos períodos vêm das próprias linhas (uma por período comparado). */
export function compareDocument(kind: string, rows: Record<string, unknown>[]): TableDocument {
  const fixed: Record<string, DocColumn> = {
    condominio: { key: 'condominio', label: 'Condomínio', weight: 1.6 },
    unidade: { key: 'unidade', label: 'Unidade' },
    nome: { key: 'nome', label: 'Nome', weight: 1.6 },
    codigo: { key: 'codigo', label: 'Código', weight: 1.2 },
    variacao_pct: { key: 'variacao_pct', label: 'Variação %', type: 'number', digits: 1 },
    unidade_medida: { key: 'unidade_medida', label: 'Un.', weight: 0.5 },
  };
  const day = (s: string) => s.replace(/(\d{4})-(\d{2})-(\d{2})/g, '$3/$2/$1');
  return {
    title: `Comparativo de consumo · ${kind === 'meter' ? 'medidores' : 'reservatórios'}`,
    columns: Object.keys(rows[0] ?? fixed).map((k) => fixed[k] ?? { key: k, label: day(k), type: 'number', digits: 3, weight: 1.3 }),
    rows: rows.map((r) => ({ ...r, unidade_medida: WORDS[String(r.unidade_medida)] ?? r.unidade_medida })),
  };
}

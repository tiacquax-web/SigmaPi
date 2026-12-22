import { formatCell, TableDocument } from '../branding/documents/document.js';
import type { CondominiumsService } from './condominiums.service.js';

type Report = Awaited<ReturnType<CondominiumsService['condoConsumption']>>;

const UTILITY: Record<string, string> = { water: 'Água', energy: 'Energia', gas: 'Gás' };
const STATUS: Record<string, string> = { ok: 'OK', parcial: 'Parcial', sem_leituras: 'Sem leituras', virada: 'Conferir (virada)' };
const unitOf = (u: string) => (u === 'm3' ? 'm³' : u);
const date = (d: Date) => formatCell(d, { type: 'date' });
const total = (t: { total: number; unidade: string }) => `${formatCell(t.total, { type: 'number', digits: 3 })} ${unitOf(t.unidade)}`;

/** Consumo por unidade (rateio) em formato de documento, para PDF e Excel. */
export function consumptionDocument(r: Report): TableDocument {
  return {
    title: 'Consumo por unidade',
    subtitle: [r.condominium.name, r.condominium.externalCode && `Código ${r.condominium.externalCode}`, `${date(r.period.from)} a ${date(r.period.to)}`].filter(Boolean).join(' · '),
    kpis: [
      ...r.totals.map((t) => ({ label: `${UTILITY[t.tipo] ?? t.tipo}: total das unidades`, value: total(t) })),
      ...r.mainTotals.map((t) => ({ label: `${UTILITY[t.tipo] ?? t.tipo}: medidor geral`, value: total(t) })),
    ],
    landscape: true,
    columns: [
      { key: 'unidade', label: 'Unidade', weight: 1.2 },
      { key: 'responsavel', label: 'Responsável', weight: 1.6 },
      { key: 'medidor', label: 'Medidor', weight: 1.3 },
      { key: 'tipo', label: 'Tipo', weight: 0.7 },
      { key: 'leitura_inicial', label: 'Leitura inicial', type: 'number', digits: 3 },
      { key: 'data_leitura_inicial', label: 'Data inicial', type: 'datetime', weight: 1.1 },
      { key: 'leitura_final', label: 'Leitura final', type: 'number', digits: 3 },
      { key: 'data_leitura_final', label: 'Data final', type: 'datetime', weight: 1.1 },
      { key: 'consumo', label: 'Consumo', type: 'number', digits: 3, weight: 0.9 },
      { key: 'unidade_medida', label: 'Un.', weight: 0.5 },
      { key: 'participacao_pct', label: '% do total', type: 'number', digits: 1, weight: 0.8 },
      { key: 'situacao', label: 'Situação', weight: 1.1 },
    ],
    rows: r.rows.map((x) => ({
      ...x,
      unidade: x.bloco ? `${x.bloco} · ${x.unidade}` : x.unidade,
      medidor: x.medidor_geral ? `${x.medidor} (geral)` : x.medidor,
      tipo: UTILITY[x.tipo] ?? x.tipo,
      unidade_medida: unitOf(x.unidade_medida),
      situacao: `${STATUS[x.situacao] ?? x.situacao}${x.trocas.length ? ' (medidor trocado)' : ''}`,
    })),
    note: 'Leitura inicial é a última até o início do período; leitura final, a última até o fim. Se o medidor foi trocado no período, o consumo soma o antigo e o novo. O medidor geral não entra na soma das unidades.',
  };
}

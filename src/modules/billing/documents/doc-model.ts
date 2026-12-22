import { APP_TIMEZONE } from '../../../common/utils/timezone.js';
import type { ResolvedBrand } from '../../branding/brand.js';
import type { BillingCycle, BillingLine, BillingTemplateSettings, BillingUtility } from '../entities/billing.entities.js';

/** Tudo o que os documentos da cobrança (filipeta, planilha, arquivo, e-mail) precisam. */
export interface BillingDoc {
  brand: ResolvedBrand;
  condominium: { name: string; externalCode: string | null };
  cycle: BillingCycle;
  lines: BillingLine[];
  template: BillingTemplateSettings;
  history: Map<string, { reference: string; consumption: number }[]>;
}

export const SERVICE: Record<BillingUtility, string> = { water: 'Água', gas: 'Gás', energy: 'Energia' };
export const MODALITY = { m3_medio: 'Valor médio da conta', concessionaria: 'Tarifa da concessionária', propria: 'Tarifa própria' } as const;
export const DIFFERENCE = { condominio: 'fica com o condomínio', igual: 'dividida igualmente entre as unidades', consumo: 'dividida pelo consumo', excedente: 'dividida pelo consumo acima do mínimo', fracao: 'dividida pela fração ideal' } as const;

export const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
export const num = (v: number | null | undefined, digits = 3) => (v === null || v === undefined ? '-' : v.toLocaleString('pt-BR', { maximumFractionDigits: digits }));
export const dateBr = (d: Date | string | null | undefined) => (d ? new Date(d).toLocaleDateString('pt-BR', { timeZone: APP_TIMEZONE }) : '-');
/** 'AAAA-MM-DD' não passa por Date, para não mudar de dia com o fuso. */
export const dayBr = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');
export const refBr = (r: string) => r.split('-').reverse().join('/');
export const periodBr = (c: Pick<BillingCycle, 'from' | 'to'>) => `${dateBr(c.from)} a ${dateBr(new Date(new Date(c.to).getTime() - 1))}`;
export const daysOf = (c: Pick<BillingCycle, 'from' | 'to'>) => Math.round((new Date(c.to).getTime() - new Date(c.from).getTime()) / 86_400_000);
export const chargedUnit = (c: BillingCycle) => c.snapshot.settings?.chargedUnit ?? 'm³';
export const measuredUnit = (c: BillingCycle) => c.snapshot.measuredUnit ?? 'm³';
export const isEstimated = (l: BillingLine) => l.meters.some((m) => m.source !== 'leitura');

/** "Medidor A (retirado com 123,4) trocado pelo B (instalado com 0) em 10/12/2026". */
export const swapNote = (m: BillingLine['meters'][number]) =>
  (m.replacements ?? []).map((r) => `Medidor ${r.oldCode} (retirado com ${num(r.oldReading)}) trocado pelo ${r.newCode} (instalado com ${num(r.newReading)}) em ${dateBr(r.at)}`);

/** Troca {campos} dos textos personalizados pelos dados da unidade. */
export function fillText(text: string, d: Pick<BillingDoc, 'brand' | 'condominium' | 'cycle'>, l?: BillingLine | null): string {
  const v: Record<string, string> = {
    servico: SERVICE[d.cycle.utility],
    referencia: refBr(d.cycle.reference),
    periodo: periodBr(d.cycle),
    condominio: d.condominium.name,
    empresa: d.brand.displayName,
    vencimento: dayBr(d.cycle.dueDate) || 'não informado',
    unidade: l?.unit.label ?? '',
    responsavel: l?.unit.responsibleName || 'responsável pela unidade',
    consumo: l ? `${num(l.consumption)} ${measuredUnit(d.cycle)}` : '',
    valor: l ? brl(l.total) : '',
  };
  return text.replace(/\{(\w+)\}/g, (all, k: string) => v[k] ?? all);
}

/** Nome de arquivo sem acentos nem símbolos. */
export const fileSlug = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'arquivo';
export const baseName = (d: Pick<BillingDoc, 'condominium' | 'cycle'>) => `${fileSlug(SERVICE[d.cycle.utility])}-${d.cycle.reference}-${fileSlug(d.condominium.name)}`;

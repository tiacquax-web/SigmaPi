/** Tipos e textos da cobrança individual (GET /admin/.../billing). */
export type BillingUtility = 'water' | 'gas' | 'energy';
export type Modality = 'm3_medio' | 'concessionaria' | 'propria';

export interface TariffTier {
  upTo: number | null;
  price: number;
  sewagePrice?: number | null;
  fixed?: boolean;
}
export interface TariffDefinition {
  mode: 'progressiva' | 'unica';
  tiers: TariffTier[];
  sewagePercent?: number | null;
  fixedFee?: number | null;
}
export interface TariffVersion {
  validFrom: string;
  definition: TariffDefinition;
}
export interface BillingTariff {
  id: string;
  condominiumId: string | null;
  name: string;
  utility: BillingUtility;
  kind: 'concessionaria' | 'propria';
  versions: TariffVersion[];
}

export interface BillingSettings {
  modality: Modality;
  averageBase: 'conta' | 'unidades';
  differenceMode: 'condominio' | 'igual' | 'consumo' | 'excedente' | 'fracao';
  excessFrom: number;
  shareCredit: boolean;
  rounding: 'exato' | 'inteiro' | 'truncado';
  conversionFactor: number;
  serviceFee: number;
  serviceFeeLabel: string;
  chargedUnit: string;
  toleranceDays: number;
  averageCycles: number;
  includeWithoutMeter: boolean;
}
export interface UtilitySetup {
  utility: BillingUtility;
  hasMeters: boolean;
  configured: boolean;
  tariffId: string | null;
  settings: BillingSettings;
}
export interface BillingUnitSetting {
  unitId: string;
  label: string;
  hasMeter: boolean;
  commonArea: boolean;
  idealFraction: number | null;
}
export interface BillingSetup {
  utilities: UtilitySetup[];
  tariffs: BillingTariff[];
  units: BillingUnitSetting[];
  next: Partial<Record<BillingUtility, { from: string; to: string; reference: string }>>;
}

export interface UtilityBill {
  total?: number | null;
  volume?: number | null;
  number?: string | null;
  dueDate?: string | null;
  nextReading?: string | null;
  notes?: string | null;
}
export interface BillingTotals {
  billAmount: number | null;
  billVolume: number | null;
  unitsVolume: number;
  commonVolume: number;
  volumeDifference: number | null;
  averagePrice: number | null;
  consumptionAmount: number;
  difference: number | null;
  differenceShared: number;
  differenceKept: number | null;
  fees: number;
  adjustments: number;
  charged: number;
}
export interface BillingCycleRow {
  id: string;
  utility: BillingUtility;
  reference: string;
  from: string;
  to: string;
  dueDate: string | null;
  status: 'aberto' | 'fechado';
  bill: UtilityBill;
  totals: Partial<BillingTotals>;
  errors: string[];
  revision: number;
  closedAt: string | null;
  closedBy: string | null;
  units: number;
  emailsSent: number;
  emailsFailed: number;
  pending: number;
}
export type MeterSituation = 'ok' | 'parcial' | 'sem_leituras' | 'virada' | 'desatualizada' | 'compensando';
export interface BillingLineMeter {
  meterId: string;
  code: string;
  initial: number | null;
  initialAt: string | null;
  final: number | null;
  finalAt: string | null;
  measured: number | null;
  consumption: number | null;
  situation: MeterSituation;
  source: 'leitura' | 'media' | 'manual';
  suggested: number | null;
  expected: number | null;
  replacements?: { at: string; oldCode: string; oldReading: number | null; newCode: string; newReading: number }[];
}
export interface BillingLine {
  id: string;
  unitId: string;
  unit: { label: string; block: string; number: string; responsibleName: string | null; email: string | null; common: boolean };
  meters: BillingLineMeter[];
  overrides: Record<string, { mode: string; value: number; reason: string; by: string | null; at: string }>;
  adjustment: { amount: number; reason: string } | null;
  consumption: number | null;
  amounts: { chargedVolume: number | null; consumption: number; difference: number; fee: number; adjustment: number; breakdown: { label: string; quantity: number | null; unitPrice: number | null; amount: number }[] };
  total: number;
  emailStatus: 'sending' | 'sent' | 'failed' | null;
  emailTo: string | null;
  emailDetail: string | null;
  emailAt: string | null;
  pending: boolean;
  warnings: string[];
}
export interface BillingCycleDetail extends Omit<BillingCycleRow, 'units' | 'emailsSent' | 'emailsFailed' | 'pending'> {
  condominium: { id: string; name: string };
  snapshot: { settings?: BillingSettings; tariff?: { name: string; validFrom: string } | null; mainMeter?: number | null; measuredUnit?: string };
  history: { at: string; by: string | null; action: string; detail: string }[];
  warnings: string[];
  lines: BillingLine[];
  sending?: boolean;
}

export const EXPORT_COLUMNS = {
  referencia: 'Referência (MM/AAAA)',
  codigo_condominio: 'Código do condomínio',
  condominio: 'Nome do condomínio',
  bloco: 'Bloco',
  unidade: 'Unidade',
  codigo_unidade: 'Código da unidade',
  responsavel: 'Responsável',
  medidor: 'Medidor',
  leitura_inicial: 'Leitura inicial',
  leitura_final: 'Leitura final',
  consumo: 'Consumo',
  valor_consumo: 'Valor do consumo',
  valor_diferenca: 'Valor da diferença',
  taxa: 'Taxa',
  ajuste: 'Ajuste',
  valor: 'Valor total',
  vencimento: 'Vencimento',
  descricao: 'Descrição',
  mes: 'Mês (MM)',
  ano: 'Ano (AAAA)',
  servico: 'Serviço (Água, Gás, Energia)',
  data_leitura_inicial: 'Data da leitura inicial',
  data_leitura_final: 'Data da leitura final',
  texto: 'Texto fixo ou vazia',
} as const;
export type ExportColumn = keyof typeof EXPORT_COLUMNS;

export interface ExportColumnDef {
  key: ExportColumn;
  width: number;
  title?: string;
  text?: string;
}

export interface BillingTemplate {
  slipTitle: string;
  slipsPerPage: 1 | 2 | 3;
  showHistory: boolean;
  showBreakdown: boolean;
  showBill: boolean;
  showResponsible: boolean;
  message: string;
  emailSubject: string;
  emailMessage: string;
  exportName: string;
  exportFormat: 'csv' | 'txt' | 'fixo' | 'xlsx';
  exportSeparator: ';' | ',' | '|' | 'tab';
  exportHeader: boolean;
  exportDecimal: ',' | '.' | 'centavos';
  exportVolumeDigits: 0 | 1 | 2 | 3;
  exportEncoding: 'auto' | 'utf8' | 'latin1';
  exportIntro: string[][];
  exportColumns: ExportColumnDef[];
  exportDescription: string;
}

export const modalityLabel: Record<Modality, string> = { m3_medio: 'm³ médio', concessionaria: 'Modelo da concessionária', propria: 'Tarifa própria' };
export const modalityHelp: Record<Modality, string> = {
  m3_medio: 'Divide o valor da conta pelo consumo. Toda unidade paga o mesmo preço por m³.',
  concessionaria: 'Aplica a tabela de faixas da concessionária ao consumo de cada unidade.',
  propria: 'Usa o preço definido pelo condomínio ou pela empresa.',
};
export const situationLabel: Record<MeterSituation, string> = {
  ok: 'Leitura',
  parcial: 'Leitura parcial',
  sem_leituras: 'Sem leitura no ciclo',
  virada: 'Leitura final menor que a inicial',
  desatualizada: 'Parou de enviar antes do fim',
  compensando: 'Compensando a média anterior',
};
export const sourceLabel = { leitura: 'Leitura', media: 'Média autorizada', manual: 'Consumo informado' } as const;

export const brl = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
export const refLabel = (r: string) => r.split('-').reverse().join('/');
/** 'AAAA-MM-DD' sem passar por Date, para não mudar de dia com o fuso. */
export const dayLabel = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—');

/** Número digitado à brasileira: "1.234,56", "1234,56" ou "1234.56". Vazio = null; inválido = NaN. */
export function parseBr(s: string): number | null {
  const t = s.trim().replace(/^R\$\s*/, '');
  if (!t) return null;
  const n = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3}){2,}$/.test(t) ? t.replace(/\./g, '') : t;
  return /^-?\d+(\.\d+)?$/.test(n) ? Number(n) : NaN;
}
export const toBr = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v).replace('.', ','));

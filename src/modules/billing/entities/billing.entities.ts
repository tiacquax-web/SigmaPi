import { Column, CreateDateColumn, Entity, PrimaryColumn, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { BreakdownItem, CalcConfig, CalcResult, MeterOverride, MeterSituation, TariffDefinition } from '../billing-math.js';

export type BillingUtility = 'water' | 'gas' | 'energy';
export const BILLING_UTILITIES: BillingUtility[] = ['water', 'gas', 'energy'];

export interface TariffVersion {
  /** AAAA-MM-DD: vale para os ciclos que terminam nesta data ou depois. */
  validFrom: string;
  definition: TariffDefinition;
}

/** Tabela de tarifas da concessionária ou tarifa própria; sem condomínio, serve para todos da empresa. */
@Entity('billing_tariffs')
export class BillingTariff {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'condominium_id', type: 'uuid', nullable: true }) condominiumId: string | null;
  @Column({ length: 120 }) name: string;
  @Column({ type: 'varchar', length: 20 }) utility: BillingUtility;
  @Column({ type: 'varchar', length: 20 }) kind: 'concessionaria' | 'propria';
  @Column({ type: 'jsonb' }) versions: TariffVersion[];
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}

export interface BillingSettings extends CalcConfig {
  /** Unidade em que o consumo é cobrado (m³, kWh ou, com conversão, kg). */
  chargedUnit: string;
  /** Leitura final com mais dias que isso antes do fim do ciclo precisa de conferência. */
  toleranceDays: number;
  /** Quantos fechamentos anteriores entram na média de consumo. */
  averageCycles: number;
  /** Unidades sem medidor também pagam mínimo, taxa e rateio da diferença. */
  includeWithoutMeter: boolean;
}

export const DEFAULT_BILLING_SETTINGS: BillingSettings = {
  modality: 'm3_medio',
  averageBase: 'conta',
  differenceMode: 'condominio',
  excessFrom: 10,
  shareCredit: false,
  rounding: 'exato',
  conversionFactor: 1,
  serviceFee: 0,
  serviceFeeLabel: 'Taxa de leitura',
  chargedUnit: '',
  toleranceDays: 3,
  averageCycles: 6,
  includeWithoutMeter: false,
};

@Entity('billing_configs')
export class BillingConfig {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'condominium_id', type: 'uuid' }) condominiumId: string;
  @Column({ type: 'varchar', length: 20 }) utility: BillingUtility;
  @Column({ name: 'tariff_id', type: 'uuid', nullable: true }) tariffId: string | null;
  @Column({ type: 'jsonb' }) settings: Partial<BillingSettings>;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}

@Entity('billing_unit_settings')
export class BillingUnitSettings {
  @PrimaryColumn({ name: 'unit_id', type: 'uuid' }) unitId: string;
  @Column({ name: 'common_area', default: false }) commonArea: boolean;
  @Column({ name: 'ideal_fraction', type: 'double precision', nullable: true }) idealFraction: number | null;
}

/** Colunas possíveis no arquivo da administradora. */
export const EXPORT_COLUMNS = [
  'referencia', 'codigo_condominio', 'condominio', 'bloco', 'unidade', 'codigo_unidade', 'responsavel', 'medidor',
  'leitura_inicial', 'leitura_final', 'consumo', 'valor_consumo', 'valor_diferenca', 'taxa', 'ajuste', 'valor', 'vencimento', 'descricao',
  'mes', 'ano', 'servico', 'data_leitura_inicial', 'data_leitura_final', 'texto',
] as const;
export type ExportColumn = (typeof EXPORT_COLUMNS)[number];

export interface ExportColumnDef {
  key: ExportColumn;
  /** Posições no arquivo de posição fixa. */
  width: number;
  /** Nome da coluna como a administradora espera; vazio = nome do campo. */
  title?: string;
  /** Conteúdo da coluna `texto`, com os mesmos {campos} dos outros textos. */
  text?: string;
}

export interface BillingTemplateSettings {
  slipTitle: string;
  /** Quantas filipetas por folha A4. */
  slipsPerPage: 1 | 2 | 3;
  showHistory: boolean;
  showBreakdown: boolean;
  showBill: boolean;
  showResponsible: boolean;
  /** Recado impresso em todas as filipetas. */
  message: string;
  emailSubject: string;
  emailMessage: string;
  /** Nome do formato (ex.: o sistema da administradora), para reaproveitar em outros condomínios. */
  exportName: string;
  exportFormat: 'csv' | 'txt' | 'fixo' | 'xlsx';
  exportSeparator: ';' | ',' | '|' | 'tab';
  exportHeader: boolean;
  exportDecimal: ',' | '.' | 'centavos';
  /** Casas decimais de leituras e consumo. */
  exportVolumeDigits: 0 | 1 | 2 | 3;
  /** auto: UTF-8 com marca no CSV e Latin-1 no TXT. */
  exportEncoding: 'auto' | 'utf8' | 'latin1';
  /** Linhas fixas antes do cabeçalho, como no arquivo-modelo da administradora. */
  exportIntro: string[][];
  exportColumns: ExportColumnDef[];
  exportDescription: string;
}

export const DEFAULT_TEMPLATE: BillingTemplateSettings = {
  slipTitle: 'Demonstrativo de consumo individual',
  slipsPerPage: 1,
  showHistory: true,
  showBreakdown: true,
  showBill: true,
  showResponsible: true,
  message: '',
  emailSubject: '{servico} · {referencia} · Unidade {unidade}',
  emailMessage: 'Olá, {responsavel}.\n\nSegue o demonstrativo de {servico} da unidade {unidade}, referente a {referencia}.',
  exportName: '',
  exportFormat: 'csv',
  exportSeparator: ';',
  exportHeader: true,
  exportDecimal: ',',
  exportVolumeDigits: 3,
  exportEncoding: 'auto',
  exportIntro: [],
  exportColumns: [
    { key: 'referencia', width: 7 },
    { key: 'bloco', width: 10 },
    { key: 'unidade', width: 10 },
    { key: 'codigo_unidade', width: 15 },
    { key: 'consumo', width: 12 },
    { key: 'valor', width: 12 },
    { key: 'vencimento', width: 10 },
    { key: 'descricao', width: 40 },
  ],
  exportDescription: '{servico} {referencia}',
};

@Entity('billing_templates')
export class BillingTemplate {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'condominium_id', type: 'uuid', nullable: true }) condominiumId: string | null;
  @Column({ type: 'jsonb' }) settings: Partial<BillingTemplateSettings>;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}

/** Conta recebida da concessionária. */
export interface UtilityBill {
  total?: number | null;
  volume?: number | null;
  number?: string | null;
  dueDate?: string | null;
  /** Próxima leitura prevista, impressa na filipeta. */
  nextReading?: string | null;
  notes?: string | null;
}

export interface CycleEvent {
  at: string;
  by: string | null;
  action: 'criado' | 'alterado' | 'media' | 'consumo' | 'ajuste' | 'fechado' | 'reaberto' | 'enviado';
  detail: string;
}

export interface CycleSnapshot {
  settings?: BillingSettings;
  tariff?: { id: string; name: string; validFrom: string; definition: TariffDefinition } | null;
  /** Consumo do medidor geral no ciclo, para comparar com a conta. */
  mainMeter?: number | null;
  measuredUnit?: string;
}

@Entity('billing_cycles')
export class BillingCycle {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'condominium_id', type: 'uuid' }) condominiumId: string;
  @Column({ type: 'varchar', length: 20 }) utility: BillingUtility;
  /** AAAA-MM. */
  @Column({ type: 'char', length: 7 }) reference: string;
  @Column({ name: 'period_from', type: 'timestamptz' }) from: Date;
  @Column({ name: 'period_to', type: 'timestamptz' }) to: Date;
  @Column({ name: 'due_date', type: 'date', nullable: true }) dueDate: string | null;
  @Column({ type: 'varchar', length: 10, default: 'aberto' }) status: 'aberto' | 'fechado';
  @Column({ type: 'jsonb', default: () => "'{}'" }) bill: UtilityBill;
  @Column({ type: 'jsonb', default: () => "'{}'" }) snapshot: CycleSnapshot;
  @Column({ type: 'jsonb', default: () => "'{}'" }) totals: Partial<CalcResult['totals']>;
  @Column({ type: 'jsonb', default: () => "'[]'" }) errors: string[];
  @Column({ type: 'jsonb', default: () => "'[]'" }) history: CycleEvent[];
  /** Quantas vezes já foi fechado. */
  @Column({ type: 'int', default: 0 }) revision: number;
  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true }) closedAt: Date | null;
  @Column({ name: 'closed_by', type: 'varchar', length: 150, nullable: true }) closedBy: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}

export interface LineMeter {
  meterId: string;
  code: string;
  unit: string;
  initial: number | null;
  initialAt: string | null;
  final: number | null;
  finalAt: string | null;
  measured: number | null;
  consumption: number | null;
  situation: MeterSituation;
  source: 'leitura' | 'media' | 'manual';
  suggested: number | null;
  /** Consumo esperado para o ciclo pela média (nulo = sem histórico). */
  expected: number | null;
  closing: { value: number; estimated: boolean } | null;
  carried: boolean;
  /** Trocas de medidor no ciclo, com as leituras de cada visor. */
  replacements?: { at: string; oldCode: string; oldReading: number | null; newCode: string; newReading: number }[];
}

export interface LineUnit {
  label: string;
  block: string;
  number: string;
  externalCode: string | null;
  responsibleName: string | null;
  email: string | null;
  common: boolean;
  idealFraction: number | null;
}

export interface LineAmounts {
  chargedVolume: number | null;
  consumption: number;
  difference: number;
  fee: number;
  adjustment: number;
  breakdown: BreakdownItem[];
}

const money = { to: (v: number) => v, from: (v: string) => Number(v) };

@Entity('billing_lines')
export class BillingLine {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'cycle_id', type: 'uuid' }) cycleId: string;
  @Column({ name: 'unit_id', type: 'uuid' }) unitId: string;
  @Column({ type: 'jsonb' }) unit: LineUnit;
  @Column({ type: 'jsonb' }) meters: LineMeter[];
  /** Consumo autorizado (média ou informado) por medidor. */
  @Column({ type: 'jsonb', default: () => "'{}'" }) overrides: Record<string, MeterOverride>;
  @Column({ type: 'jsonb', nullable: true }) adjustment: { amount: number; reason: string; by: string | null; at: string } | null;
  @Column({ type: 'double precision', nullable: true }) consumption: number | null;
  @Column({ type: 'jsonb', default: () => "'{}'" }) amounts: LineAmounts;
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0, transformer: money }) total: number;
  @Column({ name: 'email_status', type: 'varchar', length: 10, nullable: true }) emailStatus: 'sending' | 'sent' | 'failed' | null;
  @Column({ name: 'email_to', type: 'varchar', length: 200, nullable: true }) emailTo: string | null;
  @Column({ name: 'email_detail', type: 'text', nullable: true }) emailDetail: string | null;
  @Column({ name: 'email_at', type: 'timestamptz', nullable: true }) emailAt: Date | null;
}

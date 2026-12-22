import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { CondoBranding, OrgProfile } from '../../branding/brand.js';
import { MeterUtility } from '../../../common/enums.js';

/** Condomínio (ou cliente/empreendimento) que agrupa unidades, medidores e reservatórios. */
@Entity('condominiums')
export class Condominium {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 200 })
  name: string;

  /** Código do condomínio no sistema de gestão do cliente. */
  @Column({ name: 'external_code', type: 'varchar', length: 100, nullable: true })
  externalCode: string | null;

  /** CNPJ ou outro documento. */
  @Column({ type: 'varchar', length: 30, nullable: true })
  document: string | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  address: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  city: string | null;

  /** Nome do agrupamento usado nos medidores/reservatórios (groupName), para manter relatórios antigos. */
  @Column({ name: 'group_name', type: 'varchar', length: 150, nullable: true })
  groupName: string | null;

  /** Dia do mês em que fecha o ciclo de leitura (para sugerir o período do rateio). */
  @Column({ name: 'billing_day', type: 'int', default: 1 })
  billingDay: number;

  /**
   * Como avisar as unidades: webhook (o sistema de gestão do cliente envia), email (o SigmaPi envia)
   * ou off. Síndico e administradora são avisados por e-mail pelo SigmaPi e também por webhook.
   */
  @Column({ name: 'unit_notifications', type: 'varchar', length: 20, default: 'webhook' })
  unitNotifications: 'webhook' | 'email' | 'off';

  /** Envia o resumo diário (consumo, vazamentos, alertas) aos responsáveis. */
  @Column({ name: 'digest_enabled', default: true })
  digestEnabled: boolean;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  /** Ajustes do condomínio sobre os padrões: o que entra no resumo e a sensibilidade dos insights. */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  settings: CondoSettings;

  /**
   * Tipo fixo dos medidores do condomínio (ex.: 'gas' no East Side Méier). Preenchido, todo medidor
   * ligado a uma unidade daqui fica com esse tipo (gatilho no banco); nulo = cada medidor tem o seu.
   */
  @Column({ name: 'meter_utility', type: 'varchar', length: 20, nullable: true })
  meterUtility: MeterUtility | null;

  /** Marca própria (logo pode ter centenas de KB: fora das consultas; use o BrandingService). */
  @Column({ type: 'jsonb', default: () => "'{}'", select: false })
  branding?: CondoBranding;

  /** Demais dados cadastrais e contatos (CNPJ, endereço e cidade ficam nas colunas próprias). */
  @Column({ type: 'jsonb', default: () => "'{}'", select: false })
  profile?: OrgProfile;

  @Column({ default: true })
  active: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

export type DigestSection = 'consumption' | 'leaks' | 'anomalies' | 'reservoirs' | 'alerts';
export const DIGEST_SECTIONS: DigestSection[] = ['consumption', 'leaks', 'anomalies', 'reservoirs', 'alerts'];

/** O que vier vazio segue o padrão do SigmaPi (DEFAULT_CONDO_SETTINGS). */
export interface CondoSettings {
  /** Seções do resumo diário. Ausente = incluída. */
  digest?: Partial<Record<DigestSection, boolean>>;
  /** Vazamento: consumo mínimo em todas as horas de madrugada (litros por hora). */
  leakMinLitersPerHour?: number;
  /** Consumo fora do padrão: a partir de quantos % acima da média. */
  anomalyHighPercent?: number;
  /** Consumo fora do padrão: abaixo de quantos % da média (ex.: 30 = menos de 30% do normal). */
  anomalyLowPercent?: number;
  /** Tarifas para estimar custo nas análises (R$ por m³ de água, por kWh, por m³ de gás). */
  waterTariff?: number;
  energyTariff?: number;
  gasTariff?: number;
}

export const DEFAULT_CONDO_SETTINGS = { leakMinLitersPerHour: 1, anomalyHighPercent: 50, anomalyLowPercent: 30 } as const;

export function resolveCondoSettings(s: CondoSettings | null | undefined) {
  return {
    digest: Object.fromEntries(DIGEST_SECTIONS.map((k) => [k, s?.digest?.[k] ?? true])) as Record<DigestSection, boolean>,
    leakMinLitersPerHour: s?.leakMinLitersPerHour ?? DEFAULT_CONDO_SETTINGS.leakMinLitersPerHour,
    anomalyHighPercent: s?.anomalyHighPercent ?? DEFAULT_CONDO_SETTINGS.anomalyHighPercent,
    anomalyLowPercent: s?.anomalyLowPercent ?? DEFAULT_CONDO_SETTINGS.anomalyLowPercent,
  };
}

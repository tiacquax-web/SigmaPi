import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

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

  @Column({ default: true })
  active: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

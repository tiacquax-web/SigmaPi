import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type LeadStatus = 'novo' | 'em_contato' | 'proposta' | 'fechado' | 'descartado';
export const LEAD_STATUSES: LeadStatus[] = ['novo', 'em_contato', 'proposta', 'fechado', 'descartado'];

/**
 * Pedido de orçamento feito pelo site institucional.
 * É da plataforma (não de uma empresa cliente): sem tenant_id e sem RLS; só a administração
 * da plataforma enxerga, pelas rotas /api/platform/orcamentos.
 */
@Entity('leads')
export class Lead {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 120 })
  name: string;

  @Column({ length: 160 })
  email: string;

  @Column({ type: 'varchar', length: 40, nullable: true })
  phone: string | null;

  @Column({ type: 'varchar', length: 160, nullable: true })
  company: string | null;

  /** Quem está pedindo: condominio, administradora, prestadora, construtora, outro. */
  @Column({ length: 30, default: 'outro' })
  profile: string;

  @Column({ type: 'varchar', length: 80, nullable: true })
  city: string | null;

  /** Quantidade aproximada de unidades/medidores. */
  @Column({ type: 'int', nullable: true })
  units: number | null;

  /** Quantos condomínios a empresa atende (formulário das empresas de medição). */
  @Column({ type: 'int', nullable: true })
  condominiums: number | null;

  /** Como a empresa mede hoje: fotomedicao, telemetria, iot, planilha, leitura_manual. */
  @Column({ name: 'measurement_types', type: 'text', array: true, default: '{}' })
  measurementTypes: string[];

  /** agua, gas, energia, reservatorios. */
  @Column({ type: 'text', array: true, default: '{}' })
  utilities: string[];

  @Column({ type: 'text', nullable: true })
  message: string | null;

  /** Página/campanha de origem (ex.: site, utm). */
  @Column({ type: 'varchar', length: 120, nullable: true })
  source: string | null;

  @Column({ length: 20, default: 'novo' })
  status: LeadStatus;

  /** Anotações internas da equipe. */
  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** Unidade do condomínio (apartamento, casa, loja, área comum). */
@Entity('units')
@Index(['condominiumId', 'block', 'number'], { unique: true })
export class Unit {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'condominium_id', type: 'uuid' })
  condominiumId: string;

  /** Bloco ou torre (vazio se não houver). */
  @Column({ type: 'varchar', length: 50, default: '' })
  block: string;

  /** Número/identificação da unidade (101, Casa 3, Loja 02, Área comum). */
  @Column({ length: 50 })
  number: string;

  /** Código da unidade no sistema de gestão do cliente (para casar os dois sistemas). */
  @Column({ name: 'external_code', type: 'varchar', length: 100, nullable: true })
  externalCode: string | null;

  @Column({ name: 'responsible_name', type: 'varchar', length: 150, nullable: true })
  responsibleName: string | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  email: string | null;

  @Column({ type: 'varchar', length: 30, nullable: true })
  phone: string | null;

  /** O responsável recebe os alertas dos medidores da unidade (ex.: vazamento). */
  @Column({ name: 'notify_alerts', default: true })
  notifyAlerts: boolean;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

export function unitLabel(u: Pick<Unit, 'block' | 'number'>): string {
  return u.block ? `${u.block} · ${u.number}` : u.number;
}

import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export type ContactRole = 'sindico' | 'subsindico' | 'administradora' | 'zelador' | 'conselho' | 'manutencao' | 'outro';

/** Responsáveis do condomínio que recebem avisos (síndico, administradora, zelador...). */
@Entity('condo_contacts')
@Index(['condominiumId'])
export class CondoContact {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'condominium_id', type: 'uuid' })
  condominiumId: string;

  @Column({ length: 150 })
  name: string;

  @Column({ type: 'varchar', length: 30, default: 'sindico' })
  role: ContactRole;

  @Column({ type: 'varchar', length: 200, nullable: true })
  email: string | null;

  /** Telefone/WhatsApp com DDD. */
  @Column({ type: 'varchar', length: 30, nullable: true })
  phone: string | null;

  /** Recebe os alertas do condomínio na hora. */
  @Column({ name: 'notify_alerts', default: true })
  notifyAlerts: boolean;

  /** Recebe o resumo periódico (consumo, vazamentos, alertas). */
  @Column({ name: 'notify_digest', default: true })
  notifyDigest: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

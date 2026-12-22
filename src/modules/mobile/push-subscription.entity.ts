import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export const PUSH_SEVERITIES = ['info', 'warning', 'critical'] as const;
export const PUSH_TOPICS = ['all', 'reservoirs', 'meters'] as const;
export type PushSeverity = (typeof PUSH_SEVERITIES)[number];
export type PushTopic = (typeof PUSH_TOPICS)[number];

/** Aparelho (navegador ou aplicativo instalado) em que um usuário ligou os avisos. */
@Entity('push_subscriptions')
export class PushSubscription {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'tenant_id', type: 'uuid', insert: false, update: false })
  tenantId: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  /** Endereço do aparelho no serviço de push do navegador (Google, Apple, Mozilla, Microsoft). */
  @Column({ type: 'text', unique: true })
  endpoint: string;

  @Column({ length: 200 })
  p256dh: string;

  @Column({ length: 100 })
  auth: string;

  @Column({ name: 'device_label', length: 120, default: '' })
  deviceLabel: string;

  /** Avisa a partir desta severidade. */
  @Column({ name: 'min_severity', type: 'varchar', length: 20, default: 'warning' })
  minSeverity: PushSeverity;

  @Column({ type: 'varchar', length: 20, default: 'all' })
  topics: PushTopic;

  @Column({ name: 'last_sent_at', type: 'timestamptz', nullable: true })
  lastSentAt: Date | null;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

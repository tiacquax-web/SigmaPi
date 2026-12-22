import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export const WEBHOOK_EVENTS = [
  'readings.ingested',
  'alert.opened',
  'alert.updated',
  'device.status_changed',
  'insight.leak_suspected',
  'condominium.digest',
  'condominium.consumption_report',
  'condominium.billing_closed',
] as const;
export type WebhookEventName = (typeof WEBHOOK_EVENTS)[number];

/** Assinatura de webhook: o SigmaPi envia (push) eventos para os outros sistemas. */
@Entity('webhook_subscriptions')
export class WebhookSubscription {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 150 })
  name: string;

  @Column({ length: 500 })
  url: string;

  @Column({ type: 'text', array: true })
  events: string[];

  /** Segredo para assinatura HMAC-SHA256 (cabeçalho X-SigmaPi-Signature). */
  @Column({ length: 100, select: false })
  secret: string;

  @Column({ default: true })
  enabled: boolean;

  @Column({ name: 'last_status', type: 'varchar', length: 100, nullable: true })
  lastStatus: string | null;

  @Column({ name: 'last_delivery_at', type: 'timestamptz', nullable: true })
  lastDeliveryAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

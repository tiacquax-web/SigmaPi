import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Histórico de avisos enviados (e-mail, webhooks e aparelhos), para conferir quem recebeu o quê. */
@Entity('notification_log')
@Index(['condominiumId', 'createdAt'])
export class NotificationLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 20 })
  channel: 'email' | 'webhook' | 'push';

  /** Tipo do evento: alert.opened, condominium.digest, insight.leak_suspected... */
  @Column({ length: 60 })
  kind: string;

  @Column({ length: 500 })
  recipient: string;

  @Column({ name: 'recipient_name', type: 'varchar', length: 150, nullable: true })
  recipientName: string | null;

  @Column({ length: 300 })
  subject: string;

  /** sent | failed | skipped */
  @Column({ type: 'varchar', length: 20 })
  status: 'sent' | 'failed' | 'skipped';

  @Column({ type: 'text', nullable: true })
  detail: string | null;

  @Column({ name: 'condominium_id', type: 'uuid', nullable: true })
  condominiumId: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

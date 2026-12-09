import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { AlertSeverity, AlertStatus } from '../../../common/enums.js';

/** Ocorrência de alerta gerada por uma regra. */
@Entity('alerts')
@Index(['status', 'triggeredAt'])
@Index(['ruleId', 'deviceId', 'status'])
export class Alert {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'rule_id', type: 'uuid', nullable: true })
  ruleId: string | null;

  @Column({ name: 'device_id', type: 'uuid', nullable: true })
  deviceId: string | null;

  /** Preenchido em alertas do condomínio inteiro e nos gerados por regras do condomínio. */
  @Column({ name: 'condominium_id', type: 'uuid', nullable: true })
  condominiumId: string | null;

  @Column({ type: 'varchar', length: 20 })
  severity: AlertSeverity;

  @Column({ type: 'varchar', length: 20, default: AlertStatus.OPEN })
  status: AlertStatus;

  /** rule = regra do SigmaPi; provider = alarme enviado pelo provedor (ex.: GroupLink). */
  @Column({ type: 'varchar', length: 20, default: 'rule' })
  source: 'rule' | 'provider';

  /** Código do alarme do provedor (ex.: LEAKAGE). */
  @Column({ type: 'varchar', length: 50, nullable: true })
  code: string | null;

  @Column({ type: 'text' })
  message: string;

  @Column({ type: 'double precision', nullable: true })
  value: number | null;

  @Column({ name: 'triggered_at', type: 'timestamptz' })
  triggeredAt: Date;

  @Column({ name: 'acknowledged_at', type: 'timestamptz', nullable: true })
  acknowledgedAt: Date | null;

  @Column({ name: 'acknowledged_by', type: 'varchar', length: 150, nullable: true })
  acknowledgedBy: string | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;
}

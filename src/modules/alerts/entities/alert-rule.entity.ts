import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { AlertCondition, AlertSeverity, DeviceKind } from '../../../common/enums.js';

export interface AlertNotifyConfig {
  emails?: string[];
  webhookUrls?: string[];
}

/**
 * Regra de alerta. Alcance, do mais amplo ao mais específico:
 * - padrão: todos os dispositivos (ou todos de um tipo, deviceKind);
 * - condomínio (condominiumId): só os medidores das unidades e os reservatórios daquele condomínio;
 * - dispositivo (deviceId).
 * Métricas de consumo (consumption_today, condo_consumption_today) são calculadas a cada 5 minutos.
 */
@Entity('alert_rules')
export class AlertRule {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 200 })
  name: string;

  @Column({ name: 'device_id', type: 'uuid', nullable: true })
  deviceId: string | null;

  @Column({ name: 'condominium_id', type: 'uuid', nullable: true })
  condominiumId: string | null;

  @Column({ name: 'device_kind', type: 'varchar', length: 20, nullable: true })
  deviceKind: DeviceKind | null;

  @Column({ length: 50 })
  metric: string;

  @Column({ type: 'varchar', length: 20 })
  condition: AlertCondition;

  /** Valor de comparação. Para `no_data`, é o tempo máximo sem leitura em segundos. */
  @Column({ type: 'double precision' })
  threshold: number;

  @Column({ type: 'varchar', length: 20, default: AlertSeverity.WARNING })
  severity: AlertSeverity;

  /** Fecha o alerta sozinho quando a condição deixa de ser verdadeira. */
  @Column({ name: 'auto_resolve', default: true })
  autoResolve: boolean;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  notify: AlertNotifyConfig;

  @Column({ default: true })
  enabled: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

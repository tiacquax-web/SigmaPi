import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * Leitura (série temporal). No banco é uma hypertable do TimescaleDB
 * particionada por `time` (ver migration InitialSchema).
 */
@Entity('readings')
@Index(['deviceId', 'metric', 'time'])
export class Reading {
  @PrimaryColumn({ type: 'timestamptz' })
  time: Date;

  @PrimaryColumn({ name: 'device_id', type: 'uuid' })
  deviceId: string;

  @PrimaryColumn({ length: 50 })
  metric: string;

  @Column({ type: 'double precision' })
  value: number;

  @Column({ type: 'varchar', length: 20, nullable: true })
  unit: string | null;

  /** Payload original do provedor, para auditoria. */
  @Column({ type: 'jsonb', nullable: true })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  raw: Record<string, any> | null;

  @Column({ name: 'received_at', type: 'timestamptz', default: () => 'now()' })
  receivedAt: Date;
}

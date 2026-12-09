import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { DeviceKind, DeviceStatus } from '../../../common/enums.js';
import { ProviderConnection } from '../../providers/entities/provider-connection.entity.js';

export interface DeviceLocation {
  latitude?: number;
  longitude?: number;
  address?: string;
  site?: string;
}

/** Dispositivo físico vindo de um provedor (sensor, hidrômetro, telemetria de reservatório). */
@Entity('devices')
@Index(['connectionId', 'externalId'], { unique: true })
export class Device {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'connection_id', type: 'uuid' })
  connectionId: string;

  @ManyToOne(() => ProviderConnection, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'connection_id' })
  connection?: ProviderConnection;

  /** Identificador do dispositivo no provedor. */
  @Column({ name: 'external_id', length: 150 })
  externalId: string;

  @Column({ length: 200 })
  name: string;

  @Column({ type: 'varchar', length: 20, default: DeviceKind.OTHER })
  kind: DeviceKind;

  @Column({ type: 'varchar', length: 20, default: DeviceStatus.UNKNOWN })
  status: DeviceStatus;

  @Column({ name: 'last_seen_at', type: 'timestamptz', nullable: true })
  lastSeenAt: Date | null;

  @Column({ type: 'jsonb', nullable: true })
  location: DeviceLocation | null;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  metadata: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

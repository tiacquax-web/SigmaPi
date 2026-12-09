import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Device } from '../../devices/entities/device.entity.js';

/** Reservatório (caixa d'água, cisterna, tanque) monitorado por um sensor de nível. */
@Entity('reservoirs')
export class Reservoir {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'device_id', type: 'uuid', nullable: true, unique: true })
  deviceId: string | null;

  @ManyToOne(() => Device, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'device_id' })
  device?: Device | null;

  @Column({ length: 200 })
  name: string;

  @Column({ name: 'condominium_id', type: 'uuid', nullable: true })
  condominiumId: string | null;

  @Column({ name: 'group_name', type: 'varchar', length: 150, nullable: true })
  groupName: string | null;

  /** Capacidade total em litros. */
  @Column({ name: 'capacity_liters', type: 'double precision' })
  capacityLiters: number;

  /** Altura útil em centímetros (usada para converter level_cm em %). */
  @Column({ name: 'height_cm', type: 'double precision', nullable: true })
  heightCm: number | null;

  /** Nível mínimo seguro (%) — usado para sugerir regras de alerta. */
  @Column({ name: 'min_level_percent', type: 'double precision', default: 20 })
  minLevelPercent: number;

  /** Nível máximo (%) — acima disso há risco de transbordo. */
  @Column({ name: 'max_level_percent', type: 'double precision', default: 95 })
  maxLevelPercent: number;

  @Column({ default: true })
  active: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

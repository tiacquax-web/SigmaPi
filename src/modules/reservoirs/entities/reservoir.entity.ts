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

/** Ajustes do reservatório (todos opcionais). */
export interface ReservoirSettings {
  /** Abaixo disso o nível é crítico (%). */
  criticalLevelPercent?: number | null;
  /** Acima disso há transbordo (%). O "máximo" (maxLevelPercent) é o aviso de nível alto. */
  overflowLevelPercent?: number | null;
  /** Parte reservada para incêndio (%), desenhada no fundo do reservatório. */
  fireReservePercent?: number | null;
  /** Distância do sensor até o fundo (cm), somada ao nível medido. */
  sensorOffsetCm?: number | null;
  /** Nomes das faixas (ex.: os da Metam: "CUIDADO CRÍTICO", "NIVEL ALTO"). */
  labels?: { critical?: string | null; low?: string | null; high?: string | null; overflow?: string | null };
  /** Formato do desenho. */
  shape?: 'cilindro' | 'caixa' | 'cisterna';
  /**
   * Reservatório vindo de um provedor: true (padrão) = capacidade, altura e faixas seguem o
   * cadastro do provedor; false = vale o que foi ajustado no SigmaPi.
   */
  syncFromProvider?: boolean;
}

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

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  settings: ReservoirSettings;

  /** De onde veio o cadastro: null = manual; 'metam' = supervisório da Metam. */
  @Column({ type: 'varchar', length: 30, nullable: true })
  source: string | null;

  /** Últimos dados ao vivo do provedor (nível, tendência, consumo, situação). */
  @Column({ name: 'provider_data', type: 'jsonb', nullable: true })
  providerData: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

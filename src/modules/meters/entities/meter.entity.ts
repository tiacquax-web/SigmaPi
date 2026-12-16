import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { MeterUtility } from '../../../common/enums.js';
import { Device } from '../../devices/entities/device.entity.js';

/** Medidor (hidrômetro, medidor de energia ou gás) ligado a um dispositivo. */
@Entity('meters')
export class Meter {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'device_id', type: 'uuid', nullable: true, unique: true })
  deviceId: string | null;

  @ManyToOne(() => Device, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'device_id' })
  device?: Device | null;

  /** Unidade do condomínio à qual o medidor pertence. */
  @Column({ name: 'unit_id', type: 'uuid', nullable: true })
  unitId: string | null;

  /** Código/identificação do medidor (nº de série, matrícula). */
  @Column({ length: 100, unique: true })
  code: string;

  @Column({ length: 200 })
  name: string;

  @Column({ type: 'varchar', length: 20, default: MeterUtility.WATER })
  utility: MeterUtility;

  /** Unidade do totalizador (m3, kWh...). */
  @Column({ length: 20, default: 'm3' })
  unit: string;

  /** Unidade consumidora (apartamento, loja, bloco...). */
  @Column({ name: 'consumer_unit', type: 'varchar', length: 150, nullable: true })
  consumerUnit: string | null;

  /** Agrupamento (condomínio, cliente, região). */
  @Column({ name: 'group_name', type: 'varchar', length: 150, nullable: true })
  groupName: string | null;

  /** Fator multiplicador aplicado ao valor bruto (ex.: litros por pulso). */
  @Column({ type: 'double precision', default: 1 })
  multiplier: number;

  @Column({ default: true })
  active: boolean;

  /** Ajustes deste medidor (ex.: piscina que consome de madrugada de propósito). */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  settings: MeterSettings;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

export interface MeterSettings {
  /** Não apontar suspeita de vazamento neste medidor. */
  ignoreLeak?: boolean;
  /** Não apontar consumo fora do padrão neste medidor. */
  ignoreAnomaly?: boolean;
  /**
   * Medidor geral (entrada do condomínio): fica fora das somas e do ranking das unidades
   * e serve para o balanço "geral x soma das unidades" (água não individualizada).
   */
  mainMeter?: boolean;
}

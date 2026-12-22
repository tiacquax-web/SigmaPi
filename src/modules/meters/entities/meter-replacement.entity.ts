import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Troca do aparelho de um medidor. As leituras são as do visor (já com o multiplicador). */
@Entity('meter_replacements')
export class MeterReplacement {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'meter_id', type: 'uuid' })
  meterId: string;

  @Column({ name: 'replaced_at', type: 'timestamptz' })
  replacedAt: Date;

  @Column({ name: 'old_device_id', type: 'uuid', nullable: true })
  oldDeviceId: string | null;

  @Column({ name: 'new_device_id', type: 'uuid', nullable: true })
  newDeviceId: string | null;

  @Column({ name: 'old_code', length: 100 })
  oldCode: string;

  @Column({ name: 'new_code', length: 100 })
  newCode: string;

  @Column({ name: 'old_multiplier', type: 'double precision' })
  oldMultiplier: number;

  @Column({ name: 'new_multiplier', type: 'double precision' })
  newMultiplier: number;

  /** Leitura do medidor retirado. Nula: vale a última leitura que ele enviou antes da troca. */
  @Column({ name: 'old_final_reading', type: 'double precision', nullable: true })
  oldFinalReading: number | null;

  /** Leitura do medidor novo no momento da instalação. */
  @Column({ name: 'new_initial_reading', type: 'double precision' })
  newInitialReading: number;

  @Column({ type: 'varchar', length: 300, nullable: true })
  reason: string | null;

  @Column({ name: 'created_by', type: 'varchar', length: 150, nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

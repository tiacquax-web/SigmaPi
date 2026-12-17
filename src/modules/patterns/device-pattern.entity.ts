import { Column, Entity, PrimaryColumn } from 'typeorm';
import type { DevicePatternProfile, PatternEvaluation } from './pattern-math.js';

/** Padrão aprendido de cada dispositivo (medidor ou caixa d'água) e a última avaliação. */
@Entity('device_patterns')
export class DevicePattern {
  @PrimaryColumn({ name: 'device_id', type: 'uuid' })
  deviceId: string;

  @Column({ name: 'tenant_id', type: 'uuid', insert: false, update: false, select: false })
  tenantId: string;

  /** meter = consumo do medidor; reservoir = saída de água estimada pelo nível da caixa. */
  @Column({ type: 'varchar', length: 20 })
  kind: 'meter' | 'reservoir';

  /** Unidade dos valores do padrão (m3, kWh, L). */
  @Column({ type: 'varchar', length: 20 })
  unit: string;

  @Column({ type: 'varchar', length: 20 })
  status: DevicePatternProfile['status'];

  @Column({ name: 'valid_days', type: 'int', default: 0 })
  validDays: number;

  @Column({ name: 'adapted_since', type: 'date', nullable: true })
  adaptedSince: string | null;

  @Column({ type: 'jsonb' })
  profile: DevicePatternProfile;

  @Column({ name: 'learned_at', type: 'timestamptz' })
  learnedAt: Date;

  @Column({ type: 'jsonb', nullable: true })
  evaluation: PatternEvaluation | null;
}

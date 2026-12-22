import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type ResidentUtility = 'water' | 'gas' | 'energy';
export const RESIDENT_UTILITIES: ResidentUtility[] = ['water', 'gas', 'energy'];

/** Último aviso de meta enviado em cada tipo de medição, para não repetir no mesmo ciclo. */
export type GoalNotices = Partial<Record<ResidentUtility, { cycle: string; level: 'forecast' | 'over' }>>;

/** Morador de uma unidade durante um período. Só o que aconteceu entre `startsAt` e `endsAt` é dele. */
@Entity('unit_residents')
export class UnitResident {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'unit_id', type: 'uuid' }) unitId: string;
  /** Vazio enquanto o convite não é aceito. */
  @Column({ name: 'user_id', type: 'uuid', nullable: true }) userId: string | null;
  @Column({ type: 'varchar', length: 150, nullable: true }) name: string | null;
  @Column({ type: 'varchar', length: 200, nullable: true }) email: string | null;
  @Column({ type: 'varchar', length: 30, nullable: true }) phone: string | null;
  @Column({ name: 'starts_at', type: 'timestamptz' }) startsAt: Date;
  /** Primeiro instante em que a unidade já não é mais desta pessoa. */
  @Column({ name: 'ends_at', type: 'timestamptz', nullable: true }) endsAt: Date | null;
  @Column({ name: 'invite_hash', type: 'varchar', length: 64, nullable: true, select: false }) inviteHash: string | null;
  @Column({ name: 'invite_expires_at', type: 'timestamptz', nullable: true }) inviteExpiresAt: Date | null;
  @Column({ name: 'accepted_at', type: 'timestamptz', nullable: true }) acceptedAt: Date | null;
  /** Meta de consumo por ciclo, na unidade do medidor. */
  @Column({ type: 'jsonb', default: () => "'{}'" }) goals: Partial<Record<ResidentUtility, number>>;
  @Column({ name: 'goal_notices', type: 'jsonb', default: () => "'{}'" }) goalNotices: GoalNotices;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}

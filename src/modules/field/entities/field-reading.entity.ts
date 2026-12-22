import type { AiResult } from '../ai-reader.service.js';
import { Column, Entity, PrimaryColumn } from 'typeorm';

/** accepted: vale. review: espera conferência. rejected: descartada na conferência. */
export type FieldStatus = 'accepted' | 'review' | 'rejected';
export type FieldSource = 'reader' | 'resident';

/** pending e running: na fila da IA. failed: a IA não respondeu; a leitura segue pelas regras comuns. */
export type AiStatus = 'pending' | 'running' | 'done' | 'failed';

/** Motivos para não conseguir ler o visor. */
export const OCCURRENCES = ['no_access', 'broken', 'unreadable', 'not_found', 'leak', 'other'] as const;
export type Occurrence = (typeof OCCURRENCES)[number];

/** Leitura feita no local. O id vem do celular, para o reenvio não duplicar. */
@Entity('field_readings')
export class FieldReading {
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ name: 'meter_id', type: 'uuid' })
  meterId: string;

  @Column({ name: 'unit_id', type: 'uuid', nullable: true })
  unitId: string | null;

  @Column({ name: 'condominium_id', type: 'uuid', nullable: true })
  condominiumId: string | null;

  @Column({ type: 'varchar', length: 20, default: 'reader' })
  source: FieldSource;

  /** Valor do visor. Nulo quando só houve ocorrência (sem acesso, visor ilegível...). */
  @Column({ type: 'double precision', nullable: true })
  value: number | null;

  /** Valor enviado, quando a conferência corrigiu. */
  @Column({ name: 'original_value', type: 'double precision', nullable: true })
  originalValue: number | null;

  @Column({ name: 'read_at', type: 'timestamptz' })
  readAt: Date;

  @Column({ name: 'received_at', type: 'timestamptz', default: () => 'now()' })
  receivedAt: Date;

  @Column({ name: 'previous_value', type: 'double precision', nullable: true })
  previousValue: number | null;

  @Column({ name: 'previous_at', type: 'timestamptz', nullable: true })
  previousAt: Date | null;

  /** Medidor com telemetria: o que ela marcava, para comparar com o visor. */
  @Column({ name: 'telemetry_value', type: 'double precision', nullable: true })
  telemetryValue: number | null;

  @Column({ type: 'varchar', length: 30, nullable: true })
  occurrence: Occurrence | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  issues: string[];

  @Column({ type: 'varchar', length: 20 })
  status: FieldStatus;

  /** Dispositivo em cujo histórico a leitura entrou (nulo = não entrou). */
  @Column({ name: 'applied_device_id', type: 'uuid', nullable: true })
  appliedDeviceId: string | null;

  @Column({ name: 'has_photo', default: false })
  hasPhoto: boolean;

  @Column({ name: 'reader_id', type: 'uuid', nullable: true })
  readerId: string | null;

  @Column({ name: 'reader_name', type: 'varchar', length: 150, nullable: true })
  readerName: string | null;

  @Column({ type: 'double precision', nullable: true })
  latitude: number | null;

  @Column({ type: 'double precision', nullable: true })
  longitude: number | null;

  @Column({ name: 'reviewed_by', type: 'varchar', length: 150, nullable: true })
  reviewedBy: string | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @Column({ name: 'review_note', type: 'text', nullable: true })
  reviewNote: string | null;

  /** Nulo quando a leitura não passou pela IA. */
  @Column({ name: 'ai_status', type: 'varchar', length: 20, nullable: true })
  aiStatus: AiStatus | null;

  @Column({ type: 'jsonb', nullable: true })
  ai: AiResult | null;
}

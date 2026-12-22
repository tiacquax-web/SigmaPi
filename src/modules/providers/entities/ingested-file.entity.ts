import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Controle dos arquivos Batch já processados, para não importar o mesmo arquivo duas vezes. */
@Entity('ingested_files')
@Index(['connectionId', 'fileKey'], { unique: true })
export class IngestedFile {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'connection_id', type: 'uuid' })
  connectionId: string;

  @Column({ name: 'file_key', length: 1024 })
  fileKey: string;

  @Column({ length: 200 })
  etag: string;

  @Column({ type: 'varchar', length: 20 })
  kind: string;

  @Column({ type: 'int', default: 0 })
  rows: number;

  @Column({ name: 'readings_inserted', type: 'int', default: 0 })
  readingsInserted: number;

  /** Leituras do arquivo que o MQTT já tinha trazido: não entram de novo, passam a valer como do arquivo. */
  @Column({ name: 'readings_covered', type: 'int', default: 0 })
  readingsCovered: number;

  @Column({ name: 'alarms', type: 'int', default: 0 })
  alarms: number;

  @Column({ type: 'text', nullable: true })
  error: string | null;

  @Column({ name: 'processed_at', type: 'timestamptz', default: () => 'now()' })
  processedAt: Date;
}

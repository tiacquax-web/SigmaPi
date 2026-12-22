import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { forEachTenant } from '../../common/tenancy/tenant-db.js';
import { AiPermanentError, AiReaderService } from './ai-reader.service.js';
import { FieldService } from './field.service.js';

const BATCH = 5;
const MAX_ATTEMPTS = 3;

interface Job {
  id: string;
  ai_attempts: number;
  content_type: string;
  bytes: Buffer;
  utility: string;
  unit: string;
}

/**
 * Lê as fotos depois do envio, para o celular não esperar a IA. A fila fica no banco: sobrevive a
 * reinício e, com várias instâncias, cada foto vai para uma só. Se a IA falhar, a leitura segue
 * com as regras de sempre.
 */
@Injectable()
export class AiQueueService {
  private readonly logger = new Logger(AiQueueService.name);
  private running = false;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly reader: AiReaderService,
    private readonly field: FieldService,
  ) {}

  /** Adianta a próxima volta, sem esperar por ela. */
  kick() {
    void this.tick().catch((err) => this.logger.error(err));
  }

  @Interval(15_000)
  async tick() {
    if (this.running || !this.reader.available) return;
    this.running = true;
    try {
      await forEachTenant(this.db, () => this.run(), this.logger);
    } finally {
      this.running = false;
    }
  }

  private async run() {
    // Um lote por empresa em cada volta: uma fila grande não segura as outras empresas.
    const ids = await this.claim();
    if (!ids.length) return;
    const jobs: Job[] = await this.db.query(
      `SELECT f.id, f.ai_attempts, p.content_type, p.bytes, m.utility, m.unit
         FROM field_readings f JOIN field_photos p ON p.reading_id = f.id JOIN meters m ON m.id = f.meter_id
        WHERE f.id = ANY($1::uuid[])`,
      [ids],
    );
    await Promise.all(jobs.map((j) => this.process(j)));
  }

  private async claim(): Promise<string[]> {
    // "running" há mais de 10 minutos é de um processo que parou no meio.
    const res = await this.db.query(
      `WITH due AS (
         SELECT id FROM field_readings
          WHERE (ai_status = 'pending' AND (ai_at IS NULL OR ai_at < now() - ai_attempts * interval '2 minutes'))
             OR (ai_status = 'running' AND ai_at < now() - interval '10 minutes')
          ORDER BY received_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
       UPDATE field_readings f SET ai_status = 'running', ai_attempts = f.ai_attempts + 1, ai_at = now()
         FROM due WHERE f.id = due.id RETURNING f.id`,
    );
    // UPDATE no TypeORM devolve [linhas, quantidade].
    const rows: { id: string }[] = Array.isArray(res[0]) ? res[0] : res;
    return rows.map((r) => r.id);
  }

  private async process(job: Job) {
    try {
      const result = await this.reader.read({ contentType: job.content_type, bytes: job.bytes }, job);
      await this.field.applyAi(job.id, result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const over = err instanceof AiPermanentError || job.ai_attempts >= MAX_ATTEMPTS;
      this.logger.warn(`IA não leu a foto ${job.id} (tentativa ${job.ai_attempts}): ${message}`);
      await this.db.query(`UPDATE field_readings SET ai_status = $2, ai_at = now() WHERE id = $1`, [job.id, over ? 'failed' : 'pending']);
    }
  }
}

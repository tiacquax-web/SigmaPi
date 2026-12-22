import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { currentTenantId } from '../../common/tenancy/tenant-context.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { BrandingService } from '../branding/branding.service.js';
import { cycleStart } from '../../common/utils/zoned.js';
import { Actor, CondominiumsService } from '../condominiums/condominiums.service.js';
import { Meter } from '../meters/entities/meter.entity.js';
import { buildSegments, loadReplacements, loadSegments, segmentAt, type SeriesSegment, totalizerMetric } from '../meters/meter-series.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { FIELD_PROVIDER } from '../providers/entities/provider-connection.entity.js';
import { compareAi } from './ai-compare.js';
import { AiReaderService, type AiResult } from './ai-reader.service.js';
import { checkReading, CheckPoint } from './check-reading.js';
import { CreateFieldReadingDto, FieldQueryDto, FieldSettingsDto, ReviewFieldReadingDto } from './dto/field.dto.js';
import { FieldReading, FieldSource } from './entities/field-reading.entity.js';
import { parsePhoto } from './photo.js';

export type FieldActor = Actor & { id?: string | null; name?: string };

export interface FieldSettings {
  requirePhoto: boolean;
  saveLocation: boolean;
  /** Conferir a foto com IA. Depende também da cota liberada pela plataforma. */
  aiReading: boolean;
  /** Leitura enviada pelo morador passa por conferência mesmo sem nada suspeito. */
  reviewSelf: boolean;
}
const DEFAULTS: FieldSettings = { requirePhoto: true, saveLocation: false, aiReading: false, reviewSelf: true };

interface MeterContext {
  /** Trecho do medidor instalado naquele instante. Nulo: bem no momento de uma troca. */
  segment: SeriesSegment | null;
  /** Ligado a uma integração: o visor serve de conferência e não entra no histórico da telemetria. */
  telemetry: boolean;
  previous: CheckPoint | null;
  next: CheckPoint | null;
  dailyAverage: number | null;
  telemetryValue: number | null;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

@Injectable()
export class FieldService {
  constructor(
    @InjectRepository(FieldReading) private readonly repo: Repository<FieldReading>,
    @InjectRepository(Meter) private readonly meters: Repository<Meter>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly condos: CondominiumsService,
    private readonly branding: BrandingService,
    private readonly tenants: TenantsService,
    private readonly aiReader: AiReaderService,
  ) {}

  // ------------------------------------------------------------ ajustes da empresa
  async settings(): Promise<FieldSettings> {
    const [row] = await this.db.query(`SELECT field_settings AS s FROM tenants WHERE id = $1`, [currentTenantId()]);
    return { ...DEFAULTS, ...(row?.s ?? {}) };
  }

  async updateSettings(dto: FieldSettingsDto) {
    const patch = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined && v !== null));
    await this.db.query(`UPDATE tenants SET field_settings = field_settings || $2::jsonb WHERE id = $1`, [currentTenantId(), JSON.stringify(patch)]);
    return this.settings();
  }

  /** Cota de fotos por IA no mês. `limit` zero: a plataforma não liberou (ou não há chave no servidor). */
  async aiQuota(): Promise<{ limit: number; used: number }> {
    const limit = this.aiReader.available ? ((await this.tenants.current()).limits?.aiPhotosPerMonth ?? 0) : 0;
    const [{ used }] = await this.db.query(
      `SELECT count(*)::int AS used FROM field_readings WHERE ai_status IS NOT NULL AND received_at >= date_trunc('month', now() AT TIME ZONE $1) AT TIME ZONE $1`,
      [APP_TIMEZONE],
    );
    return { limit, used };
  }

  private async wantsAi(settings: FieldSettings): Promise<boolean> {
    if (!settings.aiReading) return false;
    const q = await this.aiQuota();
    return q.used < q.limit;
  }

  // ------------------------------------------------------------ celular do leiturista
  /** Condomínios que o leiturista pode ler, com o andamento do ciclo atual. */
  async condominiums(actor: FieldActor) {
    const list = (await this.condos.list(actor)).filter((c) => c.active);
    if (!list.length) return [];
    const now = new Date();
    const starts = list.map((c) => cycleStart(now, APP_TIMEZONE, c.billingDay ?? 1));
    const rows: { condominium_id: string; meters: number; done: number }[] = await this.db.query(
      `SELECT u.condominium_id, count(*)::int AS meters,
              count(*) FILTER (WHERE EXISTS (
                SELECT 1 FROM field_readings f WHERE f.meter_id = m.id AND f.status <> 'rejected' AND f.read_at >= c.start))::int AS done
         FROM unnest($1::uuid[], $2::timestamptz[]) AS c(id, start)
         JOIN units u ON u.condominium_id = c.id
         JOIN meters m ON m.unit_id = u.id AND m.active
        GROUP BY 1`,
      [list.map((c) => c.id), starts],
    );
    const by = new Map(rows.map((r) => [r.condominium_id, r]));
    return list.map((c, i) => ({
      id: c.id,
      name: c.name,
      address: c.address,
      city: c.city,
      meters: by.get(c.id)?.meters ?? 0,
      done: by.get(c.id)?.done ?? 0,
      cycleStart: starts[i],
    }));
  }

  /** Tudo o que o celular precisa para ler o condomínio inteiro sem internet. */
  async package(condominiumId: string, actor: FieldActor) {
    const condo = await this.condos.get(condominiumId, actor);
    const units = await this.condos.listUnits(condominiumId, actor);
    const now = new Date();
    const start = cycleStart(now, APP_TIMEZONE, condo.billingDay ?? 1);
    const meters = units.flatMap((u) => u.meters.filter((m) => m.active).map((m) => ({ m, u })));
    return {
      condominium: { id: condo.id, name: condo.name, address: condo.address, city: condo.city },
      brand: await this.brand(condo.id),
      cycleStart: start,
      generatedAt: now,
      settings: await this.settings(),
      meters: await this.describe(meters, start),
    };
  }

  /** Medidores como o celular precisa: leitura anterior, média e o que já foi lido desde `start`. */
  async describe(meters: { m: Meter; u: { id: string; block: string; label: string } }[], start: Date) {
    const ctx = await this.context(meters.map((x) => x.m), new Date());
    const done: { meter_id: string; value: number | null; read_at: Date; status: string; occurrence: string | null }[] = meters.length
      ? await this.db.query(
          `SELECT DISTINCT ON (meter_id) meter_id, value, read_at, status, occurrence FROM field_readings
            WHERE meter_id = ANY($1::uuid[]) AND status <> 'rejected' AND read_at >= $2
            ORDER BY meter_id, read_at DESC`,
          [meters.map((x) => x.m.id), start],
        )
      : [];
    const doneBy = new Map(done.map((d) => [d.meter_id, d]));
    return meters.map(({ m, u }) => {
        const c = ctx.get(m.id)!;
        const d = doneBy.get(m.id);
        return {
          id: m.id,
          code: m.code,
          name: m.name,
          utility: m.utility,
          unit: m.unit,
          mainMeter: !!m.settings?.mainMeter,
          telemetry: c.telemetry,
          unitId: u.id,
          block: u.block,
          unitLabel: u.label,
          previous: c.previous,
          dailyAverage: c.dailyAverage,
          current: d ? { value: d.value, readAt: d.read_at, status: d.status, occurrence: d.occurrence } : null,
        };
      });
  }

  /** Marca do condomínio com o logo embutido: aparece também sem internet. */
  async brand(condominiumId: string) {
    const b = await this.branding.forCondominium(condominiumId);
    let logoUrl = b.logoUrl;
    if (logoUrl && !logoUrl.startsWith('data:')) {
      const img = await this.branding.logoImage(b);
      logoUrl = img ? `data:image/${img.format};base64,${img.data.toString('base64')}` : null;
    }
    return { productName: b.displayName, logoUrl, primaryColor: b.primaryColor };
  }

  /** Recebe uma leitura. Reenvio do mesmo id devolve a leitura já gravada. */
  async create(dto: CreateFieldReadingDto, actor: FieldActor, source: FieldSource = 'reader') {
    const saved = await this.repo.findOne({ where: { id: dto.id } });
    if (saved) {
      if (saved.meterId !== dto.meterId) throw new ConflictException('Este envio já foi usado em outro medidor');
      return saved;
    }
    const meter = await this.meters.findOne({ where: { id: dto.meterId } });
    if (!meter) throw new NotFoundException('Medidor não encontrado');
    if (!meter.unitId) throw new BadRequestException('O medidor não está em nenhuma unidade');
    const unit = await this.condos.getUnit(meter.unitId, actor);
    if (dto.value === undefined && !dto.occurrence) throw new BadRequestException('Informe a leitura ou o motivo de não ter lido');

    const photo = parsePhoto(dto.photo);
    if (dto.photo && !photo) throw new BadRequestException('Foto inválida: envie uma imagem JPEG, PNG ou WebP de até 1,5 MB');

    const c = (await this.context([meter], dto.readAt)).get(meter.id)!;
    const issues: string[] = [];
    let review = false;
    if (!c.segment?.source) {
      issues.push('no_device');
      review = true;
    }
    if (dto.value !== undefined) {
      const r = checkReading({ value: dto.value, readAt: dto.readAt, previous: c.previous, next: c.next, dailyAverage: c.dailyAverage, utility: meter.utility, mainMeter: meter.settings?.mainMeter });
      if (r.issues.some((i) => i.code === 'invalid')) throw new BadRequestException('Leitura inválida');
      if (r.issues.some((i) => i.code === 'future')) throw new BadRequestException('A data da leitura está no futuro: confira o relógio do celular');
      issues.push(...r.issues.map((i) => i.code));
      review = r.level === 'review';
    }
    const settings = await this.settings();
    if (source === 'resident' && settings.reviewSelf) {
      issues.push('self_reading');
      review = true;
    }
    if (dto.occurrence) review = true;
    if (!photo && settings.requirePhoto && dto.value !== undefined) {
      issues.push('no_photo');
      review = true;
    }

    const useAi = !!photo && dto.value !== undefined && (await this.wantsAi(settings));

    return this.db.transaction(async (m) => {
      const reading = m.create(FieldReading, {
        id: dto.id,
        meterId: meter.id,
        unitId: unit.id,
        condominiumId: unit.condominiumId,
        source,
        value: dto.value ?? null,
        originalValue: null,
        readAt: dto.readAt,
        previousValue: c.previous?.value ?? null,
        previousAt: c.previous ? new Date(c.previous.time) : null,
        telemetryValue: c.telemetryValue,
        occurrence: dto.occurrence ?? null,
        note: dto.note?.trim() || null,
        issues,
        status: review ? 'review' : 'accepted',
        appliedDeviceId: null,
        hasPhoto: !!photo,
        readerId: actor.id ?? null,
        readerName: actor.name ?? null,
        latitude: settings.saveLocation ? (dto.latitude ?? null) : null,
        longitude: settings.saveLocation ? (dto.longitude ?? null) : null,
        aiStatus: useAi ? 'pending' : null,
        ai: null,
      });
      if (reading.status === 'accepted') reading.appliedDeviceId = await this.apply(m, reading, meter);
      await m.insert(FieldReading, reading);
      if (photo) {
        await m.query(`INSERT INTO field_photos (reading_id, content_type, bytes) VALUES ($1, $2, $3)`, [reading.id, photo.contentType, photo.bytes]);
      }
      return reading;
    });
  }

  /** Guarda o que a IA leu. Se não bate com o digitado, a leitura sai do consumo e vai para conferência. */
  async applyAi(id: string, ai: AiResult) {
    await this.db.transaction(async (m) => {
      const f = await m.findOne(FieldReading, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!f) return;
      f.ai = ai;
      f.aiStatus = 'done';
      // Se alguém já conferiu, a decisão da pessoa vale.
      if (!f.reviewedAt && f.value !== null) {
        const verdict = compareAi(f.value, ai);
        if (verdict !== 'match') {
          f.issues = [...f.issues, verdict];
          if (f.status === 'accepted') {
            await this.unapply(m, f);
            f.status = 'review';
          }
        } else if (f.status === 'review' && f.issues.includes('self_reading') && f.issues.every((i) => i === 'self_reading' || i === 'no_change')) {
          // A única pendência era conferir a foto do morador, e a IA leu o mesmo número.
          f.issues = f.issues.filter((i) => i !== 'self_reading');
          f.status = 'accepted';
          f.appliedDeviceId = await this.apply(m, f, await m.findOneOrFail(Meter, { where: { id: f.meterId } }));
        }
      }
      await m.save(f);
    });
  }

  // ------------------------------------------------------------ conferência no painel
  async list(q: FieldQueryDto, actor: FieldActor) {
    if (q.condominiumId) this.condos.assertAccess(actor, q.condominiumId);
    const allowed = (await this.condos.list(actor)).map((c) => c.id);
    const params = [allowed, q.status ?? null, q.condominiumId ?? null, q.meterId ?? null];
    const where = `f.condominium_id = ANY($1::uuid[]) AND ($2::text IS NULL OR f.status = $2)
      AND ($3::uuid IS NULL OR f.condominium_id = $3) AND ($4::uuid IS NULL OR f.meter_id = $4)`;
    const [items, [{ n }], [{ pending }]] = await Promise.all([
      this.db.query(
        `SELECT f.id, f.meter_id AS "meterId", f.unit_id AS "unitId", f.condominium_id AS "condominiumId", f.source, f.value,
                f.original_value AS "originalValue", f.read_at AS "readAt", f.received_at AS "receivedAt",
                f.previous_value AS "previousValue", f.previous_at AS "previousAt", f.telemetry_value AS "telemetryValue",
                f.occurrence, f.note, f.issues, f.status, f.applied_device_id IS NOT NULL AS applied, f.has_photo AS "hasPhoto",
                f.reader_name AS "readerName", f.latitude, f.longitude,
                f.reviewed_by AS "reviewedBy", f.reviewed_at AS "reviewedAt", f.review_note AS "reviewNote",
                f.ai_status AS "aiStatus", f.ai,
                m.code AS "meterCode", m.utility, m.unit, c.name AS "condominiumName",
                CASE WHEN u.id IS NULL THEN NULL WHEN u.block = '' THEN u.number ELSE u.block || ' · ' || u.number END AS "unitLabel"
           FROM field_readings f
           JOIN meters m ON m.id = f.meter_id
           JOIN condominiums c ON c.id = f.condominium_id
           LEFT JOIN units u ON u.id = f.unit_id
          WHERE ${where} ORDER BY f.read_at DESC, f.id LIMIT $5 OFFSET $6`,
        [...params, q.limit ?? 50, q.offset ?? 0],
      ),
      this.db.query(`SELECT count(*)::int AS n FROM field_readings f WHERE ${where}`, params),
      this.db.query(`SELECT count(*)::int AS pending FROM field_readings f WHERE f.condominium_id = ANY($1::uuid[]) AND f.status = 'review'`, [allowed]),
    ]);
    return { total: n, pending, items };
  }

  async photo(id: string, actor: FieldActor): Promise<{ contentType: string; bytes: Buffer }> {
    await this.findOne(id, actor);
    const [row] = await this.db.query(`SELECT content_type, bytes FROM field_photos WHERE reading_id = $1`, [id]);
    if (!row) throw new NotFoundException('Leitura sem foto');
    return { contentType: row.content_type, bytes: row.bytes };
  }

  /** Aceita (com ou sem correção) ou descarta. Vale também para mudar uma decisão anterior. */
  async review(id: string, dto: ReviewFieldReadingDto, actor: FieldActor) {
    await this.findOne(id, actor);
    return this.db.transaction(async (m) => {
      // Trava a linha: duas pessoas conferindo ao mesmo tempo não aplicam a leitura duas vezes.
      const f = (await m.findOne(FieldReading, { where: { id }, lock: { mode: 'pessimistic_write' } }))!;
      const meter = await m.findOneOrFail(Meter, { where: { id: f.meterId } });
      await this.unapply(m, f);
      if (dto.action === 'reject') {
        f.status = 'rejected';
      } else {
        const value = dto.value ?? f.value;
        if (value === null) throw new BadRequestException('Digite a leitura que aparece na foto ou descarte');
        if (f.value !== null && value !== f.value && f.originalValue === null) f.originalValue = f.value;
        f.value = value;
        f.status = 'accepted';
        f.appliedDeviceId = await this.apply(m, f, meter);
      }
      f.reviewedBy = actor.name ?? null;
      f.reviewedAt = new Date();
      f.reviewNote = dto.note?.trim() || null;
      return m.save(f);
    });
  }

  private async findOne(id: string, actor: FieldActor) {
    const f = await this.repo.findOne({ where: { id } });
    if (!f || !f.condominiumId) throw new NotFoundException('Leitura não encontrada');
    this.condos.assertAccess(actor, f.condominiumId);
    return f;
  }

  // ------------------------------------------------------------ histórico do medidor
  /**
   * Põe a leitura aceita no histórico, no aparelho que estava instalado na data dela (pode ter havido
   * troca depois). Devolve o dispositivo usado; nulo = tem telemetria, a leitura só confere.
   */
  private async apply(m: EntityManager, f: FieldReading, meter: Meter): Promise<string | null> {
    if (f.value === null) return null;
    const current = meter.deviceId ?? (await this.createFieldDevice(m, meter));
    const metric = totalizerMetric(meter.utility);
    const segment = segmentAt(await loadSegments(m, [current], metric), current, f.readAt);
    if (!segment?.source) throw new BadRequestException('Esta leitura é de antes da troca do medidor, e o antigo não tinha histórico. Descarte-a ou ajuste a leitura de retirada na troca.');
    if ((await this.telemetryDevices([segment.source])).size) return null;
    await m.query(
      `INSERT INTO readings (time, device_id, metric, value, unit, raw) VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       ON CONFLICT (time, device_id, metric) DO UPDATE SET value = EXCLUDED.value, unit = EXCLUDED.unit, raw = EXCLUDED.raw, received_at = now()`,
      [f.readAt, segment.source, metric, f.value / (segment.k || 1), meter.unit, JSON.stringify({ source: 'field', fieldReadingId: f.id, by: f.readerName, displayed: f.value })],
    );
    return segment.source;
  }

  private async unapply(m: EntityManager, f: FieldReading) {
    if (!f.appliedDeviceId) return;
    await m.query(`DELETE FROM readings WHERE device_id = $1 AND time = $2 AND raw->>'fieldReadingId' = $3`, [f.appliedDeviceId, f.readAt, f.id]);
    f.appliedDeviceId = null;
  }

  /** As leituras são guardadas por dispositivo: medidor sem telemetria ganha um, numa conexão interna. */
  private async createFieldDevice(m: EntityManager, meter: Meter): Promise<string> {
    // Uma conexão por empresa, mesmo com dois celulares enviando ao mesmo tempo.
    await m.query(`SELECT pg_advisory_xact_lock(hashtext('field:' || $1))`, [currentTenantId()]);
    const [current] = await m.query(`SELECT device_id FROM meters WHERE id = $1`, [meter.id]);
    if (current?.device_id) return current.device_id;
    // Cadastro interno, criado sozinho: não entra no registro de alterações em nome do leiturista.
    const [{ actor }] = await m.query(`SELECT coalesce(current_setting('app.actor', true), '') AS actor`);
    await m.query(`SELECT set_config('app.actor', '', true)`);
    let [conn] = await m.query(`SELECT id FROM provider_connections WHERE provider_code = $1`, [FIELD_PROVIDER]);
    if (!conn) {
      [conn] = await m.query(`INSERT INTO provider_connections (provider_code, name, enabled) VALUES ($1, 'Leitura em campo', false) RETURNING id`, [FIELD_PROVIDER]);
    }
    const [device] = await m.query(
      `INSERT INTO devices (connection_id, external_id, name, kind) VALUES ($1, $2, $3, 'meter')
       ON CONFLICT (connection_id, external_id) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      [conn.id, meter.id, meter.name],
    );
    await m.query(`UPDATE meters SET device_id = $2 WHERE id = $1`, [meter.id, device.id]);
    await m.query(`SELECT set_config('app.actor', $1, true)`, [actor]);
    meter.deviceId = device.id;
    return device.id;
  }

  private async telemetryDevices(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows: { id: string }[] = await this.db.query(
      `SELECT d.id FROM devices d JOIN provider_connections c ON c.id = d.connection_id WHERE d.id = ANY($1::uuid[]) AND c.provider_code <> $2`,
      [ids, FIELD_PROVIDER],
    );
    return new Set(rows.map((r) => r.id));
  }

  /** Trecho da série de cada medidor no instante `at`. Sem dispositivo ainda, o id do medidor ocupa o lugar dele. */
  private async segmentsAt(meters: Meter[], at: Date): Promise<Map<string, SeriesSegment | null>> {
    const linked = meters.filter((m) => m.deviceId);
    const loose = meters.filter((m) => !m.deviceId);
    const segments = buildSegments(
      loose.map((m) => m.id),
      loose.map((m) => ({ meterId: m.id, deviceId: m.id, multiplier: m.multiplier })),
      await loadReplacements(this.db, loose.map((m) => m.id)),
    );
    for (const metric of new Set(linked.map((m) => totalizerMetric(m.utility)))) {
      segments.push(...(await loadSegments(this.db, linked.filter((m) => totalizerMetric(m.utility) === metric).map((m) => m.deviceId!), metric)));
    }
    return new Map(meters.map((m) => [m.id, segmentAt(segments, m.deviceId ?? m.id, at) ?? null]));
  }

  /**
   * Leitura anterior, seguinte e média por dia de cada medidor em torno de `at`, sempre do aparelho
   * instalado naquele momento: a leitura do medidor novo não se compara com a do que foi retirado.
   * Com telemetria, a comparação é com o visor lido antes, porque o totalizador da integração pode
   * ter outro ponto de partida.
   */
  private async context(meters: Meter[], at: Date): Promise<Map<string, MeterContext>> {
    const segments = await this.segmentsAt(meters, at);
    const telemetry = await this.telemetryDevices([...segments.values()].map((s) => s?.source).filter((x): x is string => !!x));
    const out = new Map<string, MeterContext>();
    for (const m of meters) {
      const segment = segments.get(m.id)!;
      out.set(m.id, { segment, telemetry: !!segment?.source && telemetry.has(segment.source), previous: null, next: null, dailyAverage: null, telemetryValue: null });
    }
    const spans = JSON.stringify(
      meters.flatMap((m) => {
        const s = segments.get(m.id);
        return s?.source ? [{ meter: m.id, source: s.source, metric: totalizerMetric(m.utility), since: s.since ?? '-infinity', until: s.until ?? 'infinity' }] : [];
      }),
    );
    const span = `jsonb_to_recordset($1::jsonb) AS s(meter uuid, source uuid, metric text, since timestamptz, until timestamptz)`;
    const [rows, visors]: [
      { meter: string; prev: number | null; prev_at: Date | null; next: number | null; next_at: Date | null; first: number | null; first_at: Date | null }[],
      { meter: string; prev: number | null; prev_at: Date | null; next: number | null; next_at: Date | null }[],
    ] = await Promise.all([
      this.db.query(
        `SELECT s.meter, p.value AS prev, p.time AS prev_at, n.value AS next, n.time AS next_at, f.value AS first, f.time AS first_at
           FROM ${span}
           LEFT JOIN LATERAL (SELECT value, time FROM readings WHERE device_id = s.source AND metric = s.metric AND time < $2 AND time > s.since ORDER BY time DESC LIMIT 1) p ON true
           LEFT JOIN LATERAL (SELECT value, time FROM readings WHERE device_id = s.source AND metric = s.metric AND time > $2 AND time < s.until ORDER BY time LIMIT 1) n ON true
           LEFT JOIN LATERAL (SELECT value, time FROM readings WHERE device_id = s.source AND metric = s.metric AND time < $2 AND time > greatest(s.since, $2::timestamptz - interval '120 days') ORDER BY time LIMIT 1) f ON true`,
        [spans, at],
      ),
      this.db.query(
        `SELECT s.meter, p.value AS prev, p.read_at AS prev_at, n.value AS next, n.read_at AS next_at
           FROM ${span}
           LEFT JOIN LATERAL (SELECT value, read_at FROM field_readings WHERE meter_id = s.meter AND status = 'accepted' AND value IS NOT NULL AND read_at < $2 AND read_at > s.since ORDER BY read_at DESC LIMIT 1) p ON true
           LEFT JOIN LATERAL (SELECT value, read_at FROM field_readings WHERE meter_id = s.meter AND status = 'accepted' AND value IS NOT NULL AND read_at > $2 AND read_at < s.until ORDER BY read_at LIMIT 1) n ON true`,
        [spans, at],
      ),
    ]);
    const visorOf = new Map(visors.map((v) => [v.meter, v]));
    const point = (value: number | null, time: Date | null, k = 1): CheckPoint | null => (value === null ? null : { value: r3(value * k), time: time! });
    for (const r of rows) {
      const c = out.get(r.meter)!;
      const s = c.segment!;
      const k = s.k || 1;
      // Sem leitura depois da troca, vale a leitura de instalação do medidor novo.
      const installed: CheckPoint | null = s.mark_at && s.mark_dial !== null ? { value: s.mark_dial, time: s.mark_at } : null;
      const last = point(r.prev, r.prev_at, k);
      if (c.telemetry) {
        const v = visorOf.get(r.meter)!;
        c.telemetryValue = last?.value ?? null;
        c.previous = point(v.prev, v.prev_at) ?? installed;
        c.next = point(v.next, v.next_at);
      } else {
        c.previous = last ?? installed;
        c.next = point(r.next, r.next_at, k);
      }
      if (last && r.first !== null) {
        const days = (new Date(last.time).getTime() - new Date(r.first_at!).getTime()) / 86_400_000;
        const used = last.value - r.first * k;
        if (days >= 5 && used >= 0) c.dailyAverage = used / days;
      }
    }
    return out;
  }
}

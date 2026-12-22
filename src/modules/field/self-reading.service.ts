import { randomBytes } from 'node:crypto';
import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runAsSystem, runWithTenant } from '../../common/tenancy/tenant-context.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { CondominiumsService } from '../condominiums/condominiums.service.js';
import { AiQueueService } from './ai-queue.service.js';
import type { SelfReadingDto } from './dto/field.dto.js';
import { FieldActor, FieldService } from './field.service.js';

/** Envios por medidor em cada período: dá para corrigir um erro, não para encher o banco de fotos. */
const MAX_PER_METER = 5;
const MAX_DAYS = 60;

interface Period {
  openedAt: Date;
  closesAt: Date;
  open: boolean;
}

/**
 * Autoleitura: o gestor abre um período e manda a cada unidade o link dela; o morador fotografa o
 * medidor e digita a leitura. Medidor com telemetria fica de fora, porque já é lido sozinho.
 */
@Injectable()
export class SelfReadingService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly field: FieldService,
    private readonly condos: CondominiumsService,
    private readonly ai: AiQueueService,
  ) {}

  // ------------------------------------------------------------ gestor
  async status(condominiumId: string, actor: FieldActor) {
    await this.condos.get(condominiumId, actor);
    const [period, units, links] = await Promise.all([
      this.period(condominiumId),
      this.condos.listUnits(condominiumId, actor),
      this.db.query(`SELECT l.unit_id, l.token FROM self_reading_links l JOIN units u ON u.id = l.unit_id WHERE u.condominium_id = $1`, [condominiumId]) as Promise<{ unit_id: string; token: string }[]>,
    ]);
    const token = new Map(links.map((l) => [l.unit_id, l.token]));
    const meters = (
      await this.field.describe(
        units.flatMap((u) => u.meters.filter((m) => m.active).map((m) => ({ m, u }))),
        period?.openedAt ?? new Date(),
      )
    ).filter((m) => !m.telemetry && !m.mainMeter);
    const readable = units.filter((u) => meters.some((m) => m.unitId === u.id));
    if (period?.open) {
      // Inclui a unidade cadastrada depois que o período abriu.
      for (const u of readable) if (!token.has(u.id)) token.set(u.id, await this.createLink(u.id));
    }
    return {
      period,
      units: readable.map((u) => {
        const mine = meters.filter((m) => m.unitId === u.id);
        return { id: u.id, label: u.label, responsibleName: u.responsibleName, phone: u.phone, token: token.get(u.id) ?? null, meters: mine.length, done: mine.filter((m) => m.current).length };
      }),
    };
  }

  /** Link da unidade; se outra pessoa criou no mesmo instante, devolve o que ficou. */
  private async createLink(unitId: string): Promise<string> {
    await this.db.query(`INSERT INTO self_reading_links (unit_id, token) VALUES ($1, $2) ON CONFLICT (unit_id) DO NOTHING`, [unitId, newToken()]);
    const [row] = await this.db.query(`SELECT token FROM self_reading_links WHERE unit_id = $1`, [unitId]);
    return row.token;
  }

  async open(condominiumId: string, closesOn: string, actor: FieldActor) {
    const { units } = await this.status(condominiumId, actor);
    if (!units.length) throw new BadRequestException('Nenhuma unidade tem medidor para o morador ler');
    const [{ closes }] = await this.db.query(`SELECT ($1::date + 1)::timestamp AT TIME ZONE $2 - interval '1 second' AS closes`, [closesOn, APP_TIMEZONE]).catch(() => {
      throw new BadRequestException('Prazo inválido');
    });
    const left = new Date(closes).getTime() - Date.now();
    if (left <= 0) throw new BadRequestException('O prazo precisa ser hoje ou depois');
    if (left > MAX_DAYS * 86_400_000) throw new BadRequestException(`O prazo vai até ${MAX_DAYS} dias`);
    await this.db.query(
      `INSERT INTO self_reading_periods AS p (condominium_id, opened_at, closes_at, opened_by) VALUES ($1, now(), $2, $3)
       ON CONFLICT (condominium_id) DO UPDATE SET closes_at = EXCLUDED.closes_at, opened_by = EXCLUDED.opened_by,
         opened_at = CASE WHEN p.closes_at > now() THEN p.opened_at ELSE now() END`,
      [condominiumId, closes, actor.name ?? null],
    );
    return this.status(condominiumId, actor);
  }

  async close(condominiumId: string, actor: FieldActor) {
    await this.condos.get(condominiumId, actor);
    await this.db.query(`UPDATE self_reading_periods SET closes_at = now() WHERE condominium_id = $1 AND closes_at > now()`, [condominiumId]);
    return this.status(condominiumId, actor);
  }

  async renewLink(unitId: string, actor: FieldActor) {
    await this.condos.getUnit(unitId, actor);
    const token = newToken();
    await this.db.query(
      `INSERT INTO self_reading_links (unit_id, token) VALUES ($1, $2) ON CONFLICT (unit_id) DO UPDATE SET token = EXCLUDED.token, created_at = now()`,
      [unitId, token],
    );
    return { token };
  }

  private async period(condominiumId: string): Promise<Period | null> {
    const [p] = await this.db.query(`SELECT opened_at, closes_at, closes_at > now() AS open FROM self_reading_periods WHERE condominium_id = $1`, [condominiumId]);
    return p ? { openedAt: p.opened_at, closesAt: p.closes_at, open: p.open } : null;
  }

  // ------------------------------------------------------------ morador
  /** Para a área do morador: o link desta unidade, se o período está aberto e ainda falta leitura. */
  async pendingFor(unitId: string): Promise<{ token: string; closesAt: Date } | null> {
    const { period, meters } = await this.unitView(unitId);
    if (!period?.open || !meters.some((m) => !m.current)) return null;
    return { token: await this.createLink(unitId), closesAt: period.closesAt };
  }

  /** A página não mostra nome nem contato: quem recebeu o link por engano vê só a unidade e o medidor. */
  async page(token: string) {
    return this.withLink(token, async (unitId) => {
      const { unit, period, meters } = await this.unitView(unitId);
      return {
        brand: await this.field.brand(unit.condominiumId),
        condominiumName: unit.condominium?.name ?? '',
        unitLabel: unit.label,
        open: !!period?.open,
        closesAt: period?.closesAt ?? null,
        meters: meters.map((m) => ({
          id: m.id,
          code: m.code,
          utility: m.utility,
          unit: m.unit,
          previous: m.previous,
          dailyAverage: m.dailyAverage,
          sent: period?.open && m.current ? { value: m.current.value, readAt: m.current.readAt } : null,
        })),
      };
    });
  }

  async submit(token: string, dto: SelfReadingDto) {
    return this.withLink(token, async (unitId) => {
      const { unit, period, meters } = await this.unitView(unitId);
      if (!period?.open) throw new ForbiddenException('O prazo para enviar a leitura terminou');
      if (!meters.some((m) => m.id === dto.meterId)) throw new NotFoundException('Medidor não encontrado nesta unidade');
      const [{ n }] = await this.db.query(
        `SELECT count(*)::int AS n FROM field_readings WHERE meter_id = $1 AND source = 'resident' AND received_at >= $2 AND id <> $3`,
        [dto.meterId, period.openedAt, dto.id],
      );
      if (n >= MAX_PER_METER) throw new HttpException('Este medidor já teve muitos envios neste período. Fale com a administração.', HttpStatus.TOO_MANY_REQUESTS);
      const saved = await this.field.create({ ...dto, readAt: new Date() }, { condominiumId: unit.condominiumId, name: 'Morador' } as FieldActor, 'resident');
      if (saved.aiStatus === 'pending') this.ai.kick();
      return { value: saved.value, readAt: saved.readAt };
    });
  }

  private async unitView(unitId: string) {
    const unit = await this.condos.getUnit(unitId);
    const period = await this.period(unit.condominiumId);
    const meters = await this.field.describe(unit.meters.filter((m) => m.active).map((m) => ({ m, u: unit })), period?.openedAt ?? new Date());
    return { unit, period, meters: meters.filter((m) => !m.telemetry && !m.mainMeter) };
  }

  /** Descobre a empresa pelo link e roda só com os dados dela. */
  private async withLink<T>(token: string, fn: (unitId: string) => Promise<T>): Promise<T> {
    const [link]: { unit_id: string; tenant_id: string }[] = /^[\w-]{20,40}$/.test(token)
      ? await runAsSystem(() => this.db.query(`SELECT l.unit_id, l.tenant_id FROM self_reading_links l JOIN tenants t ON t.id = l.tenant_id AND t.active WHERE l.token = $1`, [token]))
      : [];
    if (!link) throw new NotFoundException('Este link não vale mais. Peça um novo à administração do condomínio.');
    return runWithTenant(link.tenant_id, () => fn(link.unit_id));
  }
}

const newToken = () => randomBytes(18).toString('base64url');

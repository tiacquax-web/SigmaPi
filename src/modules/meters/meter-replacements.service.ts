import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, Not } from 'typeorm';
import { DeviceKind } from '../../common/enums.js';
import { Events, MeterReplacedEvent } from '../../common/events.js';
import { Device } from '../devices/entities/device.entity.js';
import { ReplaceMeterDto } from './dto/meter.dto.js';
import { MeterReplacement } from './entities/meter-replacement.entity.js';
import { Meter } from './entities/meter.entity.js';
import { loadReplacements, totalizerMetric } from './meter-series.js';

const br = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
/** Folga para arredondamento do visor (1 litro). */
const EPS = 0.001;

/** Troca do aparelho de um medidor, mantendo o ponto de medição (unidade, histórico e ajustes). */
@Injectable()
export class MeterReplacementsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly events: EventEmitter2,
  ) {}

  async list(meterId: string) {
    if (!(await this.db.getRepository(Meter).exists({ where: { id: meterId } }))) throw new NotFoundException('Medidor não encontrado');
    return loadReplacements(this.db, [meterId]);
  }

  async replace(meterId: string, dto: ReplaceMeterDto, by: string | null) {
    const at = dto.replacedAt ?? new Date();
    if (at.getTime() > Date.now() + 60_000) throw new BadRequestException('A data da troca não pode ser no futuro');

    const { id, event } = await this.db.transaction(async (m) => {
      const meter = await this.lock(m, meterId);
      const deviceId = dto.deviceId ?? meter.deviceId;
      if (!deviceId) throw new BadRequestException('Escolha o dispositivo do medidor novo');
      const code = dto.code?.trim() || meter.code;
      const multiplier = dto.multiplier ?? meter.multiplier;
      const last = await this.latest(m, meterId);
      if (last && at <= last.replacedAt) throw new BadRequestException('Já existe uma troca deste medidor nessa data ou depois dela');
      if (code !== meter.code) await this.assertCodeFree(m, code, meterId);
      if (deviceId !== meter.deviceId) {
        await this.assertDeviceFree(m, deviceId, meterId);
        await m.update(Device, { id: deviceId }, { kind: DeviceKind.METER });
      }
      if (dto.oldFinalReading !== undefined && meter.deviceId) {
        const seen = await this.reading(m, meter.deviceId, totalizerMetric(meter.utility), last?.replacedAt ?? null, at, 'DESC');
        const dial = seen === null ? null : seen * (meter.multiplier || 1);
        if (dial !== null && dto.oldFinalReading < dial - EPS) {
          throw new BadRequestException(`A leitura do medidor retirado (${br(dto.oldFinalReading)}) é menor que a última recebida antes da troca (${br(dial)}). Confira a leitura e a data, ou deixe em branco para usar a última recebida`);
        }
      }

      const saved = await m.save(
        m.create(MeterReplacement, {
          meterId,
          replacedAt: at,
          oldDeviceId: meter.deviceId,
          newDeviceId: deviceId,
          oldCode: meter.code,
          newCode: code,
          oldMultiplier: meter.multiplier || 1,
          newMultiplier: multiplier || 1,
          oldFinalReading: dto.oldFinalReading ?? null,
          newInitialReading: dto.newInitialReading,
          reason: dto.reason?.trim() || null,
          createdBy: by,
        }),
      );
      const retiredDeviceId = meter.deviceId !== deviceId ? meter.deviceId : null;
      await m.update(Meter, { id: meterId }, { deviceId, code, multiplier, ...(meter.name === meter.code ? { name: code } : {}) });
      return { id: saved.id, event: { meterId, retiredDeviceId, deviceId } satisfies MeterReplacedEvent };
    });
    this.events.emit(Events.METER_REPLACED, event);

    const meter = await this.db.getRepository(Meter).findOneOrFail({ where: { id: meterId } });
    const replacement = (await loadReplacements(this.db, [meterId])).find((r) => r.id === id)!;
    return { meter, replacement, warnings: await this.warnings(meter, replacement) };
  }

  async undo(meterId: string, replacementId: string) {
    const event = await this.db.transaction(async (m) => {
      const meter = await this.lock(m, meterId);
      const last = await this.latest(m, meterId);
      if (!last || last.id !== replacementId) {
        const exists = await m.exists(MeterReplacement, { where: { id: replacementId, meterId } });
        if (!exists) throw new NotFoundException('Troca não encontrada');
        throw new BadRequestException('Só a última troca pode ser desfeita');
      }
      if (last.oldCode !== meter.code) await this.assertCodeFree(m, last.oldCode, meterId);
      if (last.oldDeviceId && last.oldDeviceId !== meter.deviceId) await this.assertDeviceFree(m, last.oldDeviceId, meterId);
      await m.delete(MeterReplacement, { id: last.id });
      await m.update(
        Meter,
        { id: meterId },
        { deviceId: last.oldDeviceId, code: last.oldCode, multiplier: last.oldMultiplier, ...(meter.name === last.newCode ? { name: last.oldCode } : {}) },
      );
      return { meterId, retiredDeviceId: meter.deviceId !== last.oldDeviceId ? meter.deviceId : null, deviceId: last.oldDeviceId } satisfies MeterReplacedEvent;
    });
    this.events.emit(Events.METER_REPLACED, event);
    return this.db.getRepository(Meter).findOneOrFail({ where: { id: meterId } });
  }

  /** O que merece conferência, sem impedir o registro. */
  private async warnings(meter: Meter, r: Awaited<ReturnType<typeof loadReplacements>>[number]) {
    const out: string[] = [];
    if (r.oldFinalReading === null) out.push('O medidor retirado não tem nenhuma leitura: o consumo só conta a partir da troca.');
    if (meter.deviceId) {
      const first = await this.reading(this.db.manager, meter.deviceId, totalizerMetric(meter.utility), r.replacedAt, null, 'ASC');
      const dial = first === null ? null : first * (meter.multiplier || 1);
      if (dial !== null && dial < r.newInitialReading - EPS) {
        out.push(`A primeira leitura recebida do medidor novo (${br(dial)}) é menor que a leitura de instalação (${br(r.newInitialReading)}). Confira a leitura informada.`);
      }
    }
    return out;
  }

  private async lock(m: EntityManager, id: string) {
    const meter = await m.findOne(Meter, { where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!meter) throw new NotFoundException('Medidor não encontrado');
    return meter;
  }

  private latest(m: EntityManager, meterId: string) {
    return m.findOne(MeterReplacement, { where: { meterId }, order: { replacedAt: 'DESC' } });
  }

  private async assertCodeFree(m: EntityManager, code: string, meterId: string) {
    if (await m.exists(Meter, { where: { code, id: Not(meterId) } })) throw new BadRequestException(`Já existe outro medidor com o código ${code}`);
  }

  private async assertDeviceFree(m: EntityManager, deviceId: string, meterId: string) {
    if (!(await m.exists(Device, { where: { id: deviceId } }))) throw new BadRequestException('Dispositivo não encontrado');
    const other = await m.findOne(Meter, { where: { deviceId, id: Not(meterId) } });
    if (other) throw new BadRequestException(`O dispositivo escolhido já está ligado ao medidor ${other.code}`);
  }

  /** Primeira ou última leitura bruta do dispositivo entre dois instantes. */
  private async reading(m: EntityManager, deviceId: string, metric: string, after: Date | null, before: Date | null, order: 'ASC' | 'DESC'): Promise<number | null> {
    const rows: { value: number }[] = await m.query(
      `SELECT value FROM readings
        WHERE device_id IN (SELECT id FROM devices) AND device_id = $1 AND metric = $2
          AND ($3::timestamptz IS NULL OR time > $3) AND ($4::timestamptz IS NULL OR time < $4)
        ORDER BY time ${order} LIMIT 1`,
      [deviceId, metric, after, before],
    );
    return rows.length ? Number(rows[0].value) : null;
  }
}

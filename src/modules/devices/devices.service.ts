import { Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, In, LessThan, MoreThan, Repository } from 'typeorm';
import { DeviceKind, DeviceStatus } from '../../common/enums.js';
import { DeviceStatusEvent, Events } from '../../common/events.js';
import { NormalizedDevice } from '../providers/provider-adapter.interface.js';
import { DeviceQueryDto, UpdateDeviceDto } from './dto/device.dto.js';
import { Device } from './entities/device.entity.js';

@Injectable()
export class DevicesService {
  constructor(
    @InjectRepository(Device) private readonly repo: Repository<Device>,
    private readonly events: EventEmitter2,
  ) {}

  async findAll(q: DeviceQueryDto): Promise<{ total: number; items: Device[] }> {
    const base = { kind: q.kind, status: q.status, connectionId: q.connectionId };
    const where = q.search
      ? [
          { ...base, name: ILike(`%${q.search}%`) },
          { ...base, externalId: ILike(`%${q.search}%`) },
        ]
      : base;
    const [items, total] = await this.repo.findAndCount({
      where,
      order: { name: 'ASC' },
      take: q.limit,
      skip: q.offset,
    });
    return { total, items };
  }

  async findOne(id: string): Promise<Device> {
    const device = await this.repo.findOne({ where: { id } });
    if (!device) throw new NotFoundException('Dispositivo não encontrado');
    return device;
  }

  async findByIds(ids: string[]): Promise<Device[]> {
    return ids.length ? this.repo.find({ where: { id: In(ids) } }) : [];
  }

  async update(id: string, dto: UpdateDeviceDto): Promise<Device> {
    const device = await this.findOne(id);
    Object.assign(device, dto);
    return this.repo.save(device);
  }

  async remove(id: string): Promise<void> {
    await this.repo.delete(id);
  }

  /** Cria/atualiza dispositivos informados pelo provedor. */
  async upsertFromProvider(connectionId: string, devices: NormalizedDevice[]): Promise<void> {
    // Um mesmo lote pode citar o dispositivo várias vezes: fica a última ocorrência.
    devices = [...new Map(devices.map((d) => [d.externalId, d])).values()];
    if (!devices.length) return;
    const existing = await this.repo.find({
      where: { connectionId, externalId: In(devices.map((d) => d.externalId)) },
    });
    const byExternal = new Map(existing.map((d) => [d.externalId, d]));
    const toSave = devices.map((nd) => {
      const current = byExternal.get(nd.externalId);
      return this.repo.create({
        ...(current ?? { connectionId, externalId: nd.externalId, kind: DeviceKind.OTHER }),
        name: nd.name ?? current?.name ?? nd.externalId,
        // O tipo definido manualmente tem prioridade sobre o do provedor.
        kind: current && current.kind !== DeviceKind.OTHER ? current.kind : (nd.kind ?? DeviceKind.OTHER),
        location: nd.location ?? current?.location ?? null,
        metadata: { ...(current?.metadata ?? {}), ...(nd.metadata ?? {}) },
      });
    });
    await this.repo.save(toSave);
  }

  /** Resolve IDs externos em dispositivos, criando os que ainda não existem. */
  async resolveExternalIds(connectionId: string, externalIds: string[]): Promise<Map<string, Device>> {
    const unique = [...new Set(externalIds)];
    const found = await this.repo.find({ where: { connectionId, externalId: In(unique) } });
    const map = new Map(found.map((d) => [d.externalId, d]));
    const missing = unique.filter((id) => !map.has(id));
    if (missing.length) {
      await this.repo
        .createQueryBuilder()
        .insert()
        .into(Device)
        .values(missing.map((externalId) => ({ connectionId, externalId, name: externalId })))
        .orIgnore()
        .execute();
      const created = await this.repo.find({ where: { connectionId, externalId: In(missing) } });
      created.forEach((d) => map.set(d.externalId, d));
    }
    return map;
  }

  /** Marca como online os dispositivos que enviaram leituras. */
  async touch(lastSeen: Map<string, Date>): Promise<void> {
    for (const [deviceId, seenAt] of lastSeen) {
      const device = await this.repo.findOne({ where: { id: deviceId } });
      if (!device) continue;
      const wasOnline = device.status === DeviceStatus.ONLINE;
      if (!device.lastSeenAt || device.lastSeenAt < seenAt) device.lastSeenAt = seenAt;
      device.status = DeviceStatus.ONLINE;
      await this.repo.save(device);
      if (!wasOnline) this.emitStatus(device);
    }
  }

  /**
   * Marca como offline quem está sem comunicação há mais de `maxSilenceMs`. Dispositivos de
   * conexões por arquivo (Batch, sem MQTT) usam `settings.batch.offlineAfterMinutes`
   * (padrão BATCH_OFFLINE_AFTER_MIN), porque as leituras já chegam com horas de atraso.
   */
  async markStaleOffline(maxSilenceMs: number): Promise<number> {
    const limit = new Date(Date.now() - maxSilenceMs);
    const stale = await this.repo.find({
      where: { status: DeviceStatus.ONLINE, lastSeenAt: LessThan(limit) },
      relations: { connection: true },
    });
    let changed = 0;
    for (const device of stale) {
      const silence = Date.now() - (device.lastSeenAt?.getTime() ?? 0);
      if (silence <= offlineAfterMs(device.connection?.settings, maxSilenceMs)) continue;
      device.status = DeviceStatus.OFFLINE;
      delete device.connection;
      await this.repo.save(device);
      this.emitStatus(device);
      changed++;
    }
    changed += await this.reviveRecent(maxSilenceMs);
    return changed;
  }

  /**
   * Volta para online o dispositivo de conexão Batch que está offline mas teve leitura dentro
   * do prazo da conexão (ex.: ficou offline por um prazo menor e o prazo foi aumentado depois).
   */
  private async reviveRecent(defaultMs: number): Promise<number> {
    const widest = new Date(Date.now() - Math.max(defaultMs, BATCH_OFFLINE_AFTER_MIN * 60_000, 24 * 3600_000));
    const candidates = await this.repo.find({
      where: { status: DeviceStatus.OFFLINE, lastSeenAt: MoreThan(widest) },
      relations: { connection: true },
    });
    let changed = 0;
    for (const device of candidates) {
      const settings = device.connection?.settings as Record<string, unknown> | undefined;
      if (!(settings?.batch as { driver?: string } | undefined)?.driver && !settings?.offlineAfterMinutes) continue;
      const silence = Date.now() - (device.lastSeenAt?.getTime() ?? 0);
      if (silence > offlineAfterMs(settings, defaultMs)) continue;
      device.status = DeviceStatus.ONLINE;
      delete device.connection;
      await this.repo.save(device);
      this.emitStatus(device);
      changed++;
    }
    return changed;
  }

  private emitStatus(device: Device): void {
    const payload: DeviceStatusEvent = {
      deviceId: device.id,
      status: device.status,
      lastSeenAt: device.lastSeenAt,
    };
    this.events.emit(Events.DEVICE_STATUS_CHANGED, payload);
  }
}

export const BATCH_OFFLINE_AFTER_MIN = 240;

/** Tempo sem leitura até ficar offline, conforme o tipo da conexão. */
export function offlineAfterMs(settings: Record<string, unknown> | null | undefined, defaultMs: number): number {
  // Conector configurável: o prazo é escolhido na conexão.
  const own = Number(settings?.offlineAfterMinutes);
  if (own > 0) return Math.max(defaultMs, own * 60_000);
  const batch = settings?.batch as { driver?: string; offlineAfterMinutes?: number } | undefined;
  // Também com MQTT: os medidores da GroupLink só transmitem algumas vezes por dia.
  if (!batch?.driver) return defaultMs;
  const min = Number(batch.offlineAfterMinutes);
  return Math.max(defaultMs, (Number.isFinite(min) && min > 0 ? min : BATCH_OFFLINE_AFTER_MIN) * 60_000);
}

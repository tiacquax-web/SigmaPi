import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { DeviceKind, Metrics } from '../../common/enums.js';
import { DevicesService } from '../devices/devices.service.js';
import { LatestReading, ReadingsService } from '../readings/readings.service.js';
import { CreateReservoirDto, UpdateReservoirDto } from './dto/reservoir.dto.js';
import { Reservoir, ReservoirSettings } from './entities/reservoir.entity.js';
import { NormalizedReservoir } from '../providers/provider-adapter.interface.js';

export interface ReservoirState {
  levelPercent: number | null;
  volumeLiters: number | null;
  status: 'low' | 'normal' | 'high' | 'unknown';
  /** Faixa detalhada: crítico < baixo (mínimo) < normal < alto (máximo) < transbordo. */
  band: 'critical' | 'low' | 'normal' | 'high' | 'overflow' | 'unknown';
  measuredAt: Date | null;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

@Injectable()
export class ReservoirsService {
  constructor(
    @InjectRepository(Reservoir) private readonly repo: Repository<Reservoir>,
    private readonly readings: ReadingsService,
    private readonly devices: DevicesService,
  ) {}

  findAll(groupName?: string, condominiumId?: string) {
    return this.repo.find({ where: { ...(groupName ? { groupName } : {}), ...(condominiumId ? { condominiumId } : {}) }, order: { name: 'ASC' } });
  }

  async findOne(id: string) {
    const r = await this.repo.findOne({ where: { id } });
    if (!r) throw new NotFoundException('Reservatório não encontrado');
    return r;
  }

  async create(dto: CreateReservoirDto) {
    if (dto.deviceId) await this.devices.update(dto.deviceId, { kind: DeviceKind.RESERVOIR });
    return this.repo.save(this.repo.create(dto));
  }

  async update(id: string, dto: UpdateReservoirDto) {
    const reservoir = await this.findOne(id);
    if (dto.deviceId) await this.devices.update(dto.deviceId, { kind: DeviceKind.RESERVOIR });
    const { settings, ...rest } = dto;
    Object.assign(reservoir, rest);
    if (settings) reservoir.settings = { ...(reservoir.settings ?? {}), ...settings, labels: { ...(reservoir.settings?.labels ?? {}), ...(settings.labels ?? {}) } };
    return this.repo.save(reservoir);
  }

  /**
   * Reservatórios cadastrados no provedor (ex.: supervisório da Metam): guarda os dados ao vivo,
   * cria os que faltam (se pedido) e, enquanto a sincronização estiver ligada no reservatório,
   * segue a capacidade, a altura e as faixas do provedor.
   */
  async syncFromProvider(connectionId: string, source: string, list: NormalizedReservoir[]): Promise<{ created: number; updated: number }> {
    if (!list.length) return { created: 0, updated: 0 };
    const devices = await this.devices.resolveExternalIds(connectionId, list.map((r) => r.externalDeviceId));
    const ids = [...devices.values()].map((d) => d.id);
    const existing = new Map((await this.repo.find({ where: { deviceId: In(ids) } })).map((r) => [r.deviceId, r]));
    let created = 0;
    let updated = 0;
    for (const nr of list) {
      const device = devices.get(nr.externalDeviceId);
      if (!device) continue;
      let r = existing.get(device.id);
      if (!r) {
        if (!nr.create || !nr.capacityLiters) continue;
        if (device.kind !== DeviceKind.RESERVOIR) await this.devices.update(device.id, { kind: DeviceKind.RESERVOIR });
        r = this.repo.create({ deviceId: device.id, name: nr.name.slice(0, 200), groupName: nr.groupName?.slice(0, 150) ?? null, capacityLiters: nr.capacityLiters, source, settings: { syncFromProvider: true } });
        created++;
      } else {
        updated++;
      }
      r.providerData = nr.live ?? r.providerData ?? null;
      if (nr.sync && r.settings?.syncFromProvider !== false) ReservoirsService.applyProvider(r, nr);
      const saved = await this.repo.save(r);
      existing.set(device.id, saved);
    }
    return { created, updated };
  }

  /** Copia do provedor o que ele informa (capacidade, altura, faixas, nomes das faixas). */
  static applyProvider(r: Reservoir, nr: NormalizedReservoir): void {
    if (finite(nr.capacityLiters) && nr.capacityLiters > 0) r.capacityLiters = nr.capacityLiters;
    if (finite(nr.heightCm) && nr.heightCm > 0) r.heightCm = nr.heightCm;
    const t = nr.thresholds ?? {};
    if (finite(t.lowPercent)) r.minLevelPercent = t.lowPercent;
    if (finite(t.highPercent)) r.maxLevelPercent = t.highPercent;
    const settings: ReservoirSettings = { ...(r.settings ?? {}) };
    if (finite(t.criticalPercent)) settings.criticalLevelPercent = t.criticalPercent;
    if (finite(t.overflowPercent)) settings.overflowLevelPercent = t.overflowPercent;
    if (nr.fireReservePercent !== undefined) settings.fireReservePercent = nr.fireReservePercent ?? null;
    const labels = Object.fromEntries(Object.entries(nr.labels ?? {}).filter(([, v]) => !!v));
    if (Object.keys(labels).length) settings.labels = { ...(settings.labels ?? {}), ...labels };
    r.settings = settings;
  }

  async remove(id: string) {
    await this.repo.delete(id);
  }

  /** Converte a última leitura em nível (%), volume (L) e situação. */
  static computeState(reservoir: Reservoir, latest: LatestReading[]): ReservoirState {
    const pct = latest.find((l) => l.metric === Metrics.LEVEL_PERCENT);
    const cm = latest.find((l) => l.metric === Metrics.LEVEL_CM);
    const cfg = reservoir.settings ?? {};
    let levelPercent: number | null = null;
    let measuredAt: Date | null = null;
    if (pct) {
      levelPercent = pct.value;
      measuredAt = pct.time;
    } else if (cm && reservoir.heightCm) {
      levelPercent = ((cm.value + (cfg.sensorOffsetCm ?? 0)) / reservoir.heightCm) * 100;
      measuredAt = cm.time;
    }
    if (levelPercent === null) return { levelPercent, volumeLiters: null, status: 'unknown', band: 'unknown', measuredAt };
    levelPercent = Math.max(0, Math.min(100, levelPercent));
    const status =
      levelPercent < reservoir.minLevelPercent ? 'low' : levelPercent > reservoir.maxLevelPercent ? 'high' : 'normal';
    const band =
      finite(cfg.criticalLevelPercent) && levelPercent < cfg.criticalLevelPercent
        ? 'critical'
        : finite(cfg.overflowLevelPercent) && levelPercent >= cfg.overflowLevelPercent
          ? 'overflow'
          : status;
    return {
      levelPercent: Math.round(levelPercent * 10) / 10,
      volumeLiters: Math.round((levelPercent / 100) * reservoir.capacityLiters),
      status,
      band,
      measuredAt,
    };
  }

  async listWithState(groupName?: string, condominiumId?: string) {
    const list = await this.findAll(groupName, condominiumId);
    const deviceIds = list.map((r) => r.deviceId).filter((id): id is string => !!id);
    const latest = await this.readings.latest(deviceIds);
    return list.map((r) => ({
      ...r,
      state: ReservoirsService.computeState(
        r,
        latest.filter((l) => l.deviceId === r.deviceId),
      ),
    }));
  }

  async withState(id: string) {
    const r = await this.findOne(id);
    const latest = r.deviceId ? await this.readings.latest([r.deviceId]) : [];
    return { ...r, state: ReservoirsService.computeState(r, latest) };
  }
}

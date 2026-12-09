import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DeviceKind, Metrics } from '../../common/enums.js';
import { DevicesService } from '../devices/devices.service.js';
import { LatestReading, ReadingsService } from '../readings/readings.service.js';
import { CreateReservoirDto, UpdateReservoirDto } from './dto/reservoir.dto.js';
import { Reservoir } from './entities/reservoir.entity.js';

export interface ReservoirState {
  levelPercent: number | null;
  volumeLiters: number | null;
  status: 'low' | 'normal' | 'high' | 'unknown';
  measuredAt: Date | null;
}

@Injectable()
export class ReservoirsService {
  constructor(
    @InjectRepository(Reservoir) private readonly repo: Repository<Reservoir>,
    private readonly readings: ReadingsService,
    private readonly devices: DevicesService,
  ) {}

  findAll(groupName?: string) {
    return this.repo.find({ where: groupName ? { groupName } : {}, order: { name: 'ASC' } });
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
    return this.repo.save(Object.assign(reservoir, dto));
  }

  async remove(id: string) {
    await this.repo.delete(id);
  }

  /** Converte a última leitura em nível (%), volume (L) e situação. */
  static computeState(reservoir: Reservoir, latest: LatestReading[]): ReservoirState {
    const pct = latest.find((l) => l.metric === Metrics.LEVEL_PERCENT);
    const cm = latest.find((l) => l.metric === Metrics.LEVEL_CM);
    let levelPercent: number | null = null;
    let measuredAt: Date | null = null;
    if (pct) {
      levelPercent = pct.value;
      measuredAt = pct.time;
    } else if (cm && reservoir.heightCm) {
      levelPercent = (cm.value / reservoir.heightCm) * 100;
      measuredAt = cm.time;
    }
    if (levelPercent === null) return { levelPercent, volumeLiters: null, status: 'unknown', measuredAt };
    levelPercent = Math.max(0, Math.min(100, levelPercent));
    const status =
      levelPercent < reservoir.minLevelPercent ? 'low' : levelPercent > reservoir.maxLevelPercent ? 'high' : 'normal';
    return {
      levelPercent: Math.round(levelPercent * 10) / 10,
      volumeLiters: Math.round((levelPercent / 100) * reservoir.capacityLiters),
      status,
      measuredAt,
    };
  }

  async listWithState(groupName?: string) {
    const list = await this.findAll(groupName);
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

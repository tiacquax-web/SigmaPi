import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DeviceKind, Metrics } from '../../common/enums.js';
import { DevicesService } from '../devices/devices.service.js';
import { ReadingsService } from '../readings/readings.service.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { CreateMeterDto, UpdateMeterDto } from './dto/meter.dto.js';
import { Meter } from './entities/meter.entity.js';

@Injectable()
export class MetersService {
  constructor(
    @InjectRepository(Meter) private readonly repo: Repository<Meter>,
    private readonly readings: ReadingsService,
    private readonly devices: DevicesService,
    private readonly tenants: TenantsService,
  ) {}

  /** Medidores com o condomínio e a unidade onde estão. */
  async findAll(groupName?: string) {
    const list = await this.repo.find({ where: groupName ? { groupName } : {}, order: { name: 'ASC' } });
    if (!list.length) return [];
    const rows: { id: string; condominium_id: string; condominium_name: string; unit_label: string }[] = await this.repo.query(
      `SELECT m.id, u.condominium_id, c.name AS condominium_name,
              CASE WHEN u.block = '' THEN u.number ELSE u.block || ' · ' || u.number END AS unit_label
         FROM meters m JOIN units u ON u.id = m.unit_id JOIN condominiums c ON c.id = u.condominium_id`,
    );
    const by = new Map(rows.map((r) => [r.id, r]));
    return list.map((m) => {
      const r = by.get(m.id);
      return { ...m, condominiumId: r?.condominium_id ?? null, condominiumName: r?.condominium_name ?? null, unitLabel: r?.unit_label ?? null };
    });
  }

  async findOne(id: string) {
    const meter = await this.repo.findOne({ where: { id } });
    if (!meter) throw new NotFoundException('Medidor não encontrado');
    return meter;
  }

  async create(dto: CreateMeterDto) {
    await this.tenants.assertLimit('maxMeters');
    if (dto.deviceId) await this.devices.update(dto.deviceId, { kind: DeviceKind.METER });
    return this.repo.save(this.repo.create(dto));
  }

  async update(id: string, dto: UpdateMeterDto) {
    const meter = await this.findOne(id);
    if (dto.deviceId) await this.devices.update(dto.deviceId, { kind: DeviceKind.METER });
    return this.repo.save(Object.assign(meter, dto));
  }

  async remove(id: string) {
    await this.repo.delete(id);
  }

  /** Medidor com a última leitura do totalizador já com o multiplicador aplicado. */
  async withLatest(id: string) {
    const meter = await this.findOne(id);
    if (!meter.deviceId) return { ...meter, latest: null };
    const [latest] = await this.readings.latest([meter.deviceId], Metrics.VOLUME);
    return {
      ...meter,
      latest: latest ? { time: latest.time, value: latest.value * meter.multiplier, unit: meter.unit } : null,
    };
  }
}

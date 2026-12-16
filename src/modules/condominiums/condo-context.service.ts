import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Meter } from '../meters/entities/meter.entity.js';
import { Reservoir } from '../reservoirs/entities/reservoir.entity.js';
import { CondoContact } from './entities/condo-contact.entity.js';
import { Condominium } from './entities/condominium.entity.js';
import { Unit, unitLabel } from './entities/unit.entity.js';

/** Contexto de um dispositivo: condomínio, unidade, medidor e quem deve ser avisado. */
export interface CondoContext {
  condominium: { id: string; name: string; externalCode: string | null; unitNotifications: string } | null;
  unit: {
    id: string;
    label: string;
    block: string;
    number: string;
    externalCode: string | null;
    responsibleName: string | null;
    email: string | null;
    phone: string | null;
    notifyAlerts: boolean;
  } | null;
  meter: { id: string; code: string; name: string; utility: string } | null;
  reservoir: { id: string; name: string; capacityLiters: number; minLevelPercent: number; maxLevelPercent: number } | null;
  contacts: { name: string; role: string; email: string | null; phone: string | null; notifyAlerts: boolean; alertTopics: string; notifyDigest: boolean }[];
}

@Injectable()
export class CondoContextService {
  constructor(
    @InjectRepository(Meter) private readonly meters: Repository<Meter>,
    @InjectRepository(Reservoir) private readonly reservoirs: Repository<Reservoir>,
    @InjectRepository(Unit) private readonly units: Repository<Unit>,
    @InjectRepository(Condominium) private readonly condos: Repository<Condominium>,
    @InjectRepository(CondoContact) private readonly contacts: Repository<CondoContact>,
  ) {}

  async forDevice(deviceId: string): Promise<CondoContext> {
    const ctx: CondoContext = { condominium: null, unit: null, meter: null, reservoir: null, contacts: [] };
    const meter = await this.meters.findOne({ where: { deviceId } });
    let condoId: string | null = null;
    if (meter) {
      ctx.meter = { id: meter.id, code: meter.code, name: meter.name, utility: meter.utility };
      const unit = meter.unitId ? await this.units.findOne({ where: { id: meter.unitId } }) : null;
      if (unit) {
        condoId = unit.condominiumId;
        ctx.unit = {
          id: unit.id,
          label: unitLabel(unit),
          block: unit.block,
          number: unit.number,
          externalCode: unit.externalCode,
          responsibleName: unit.responsibleName,
          email: unit.email,
          phone: unit.phone,
          notifyAlerts: unit.notifyAlerts,
        };
      }
    } else {
      const r = await this.reservoirs.findOne({ where: { deviceId } });
      if (r) {
        ctx.reservoir = { id: r.id, name: r.name, capacityLiters: r.capacityLiters, minLevelPercent: r.minLevelPercent, maxLevelPercent: r.maxLevelPercent };
        condoId = r.condominiumId;
      }
    }
    if (condoId) await this.fillCondo(ctx, condoId);
    return ctx;
  }

  /** Contexto de um alerta: pelo dispositivo ou, em alertas do condomínio inteiro, pelo condomínio. */
  async forAlert(alert: { deviceId: string | null; condominiumId?: string | null }): Promise<CondoContext> {
    if (alert.deviceId) {
      const ctx = await this.forDevice(alert.deviceId);
      if (!ctx.condominium && alert.condominiumId) await this.fillCondo(ctx, alert.condominiumId);
      return ctx;
    }
    const ctx: CondoContext = { condominium: null, unit: null, meter: null, reservoir: null, contacts: [] };
    if (alert.condominiumId) await this.fillCondo(ctx, alert.condominiumId);
    return ctx;
  }

  async fillCondo(ctx: CondoContext, condoId: string) {
    const condo = await this.condos.findOne({ where: { id: condoId } });
    if (!condo) return;
    ctx.condominium = { id: condo.id, name: condo.name, externalCode: condo.externalCode, unitNotifications: condo.unitNotifications };
    ctx.contacts = (await this.contacts.find({ where: { condominiumId: condo.id } })).map((c) => ({
      name: c.name,
      role: c.role,
      email: c.email,
      phone: c.phone,
      notifyAlerts: c.notifyAlerts,
      alertTopics: c.alertTopics ?? 'all',
      notifyDigest: c.notifyDigest,
    }));
  }
}

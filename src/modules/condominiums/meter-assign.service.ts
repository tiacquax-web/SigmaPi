import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { DeviceKind, MeterUtility } from '../../common/enums.js';
import { Meter } from '../meters/entities/meter.entity.js';
import { FIELD_PROVIDER } from '../providers/entities/provider-connection.entity.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { MeterAssignDto, MeterAssignRowDto } from './dto/meter-assign.dto.js';
import { Condominium } from './entities/condominium.entity.js';
import { Unit, unitLabel } from './entities/unit.entity.js';
import { norm, unitKey, unitOf } from './meter-assign.js';

type DeviceRow = { id: string; external_id: string; name: string; kind: string; vertical: string | null; provider: string | null };

export interface MeterAssignResultRow {
  line: number;
  status: 'create' | 'update' | 'unchanged' | 'error';
  message?: string;
  meterCode?: string;
  meterName?: string;
  condominium?: string | null;
  unit?: string | null;
  newCondominium?: boolean;
  newUnit?: boolean;
}

/**
 * Cadastro e associação de medidores em lote: a partir de dispositivos que vieram de uma integração
 * (ex.: todo o inventário da GroupLink) ou de uma planilha. Cria o medidor quando falta, liga ao
 * dispositivo e coloca na unidade do condomínio (criando condomínio e unidade quando preciso).
 */
@Injectable()
export class MeterAssignService {
  constructor(
    @InjectRepository(Condominium) private readonly condos: Repository<Condominium>,
    @InjectRepository(Unit) private readonly units: Repository<Unit>,
    @InjectRepository(Meter) private readonly meters: Repository<Meter>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly tenants: TenantsService,
  ) {}

  async assign(dto: MeterAssignDto) {
    const dry = !!dto.dryRun;
    const [condos, units, meters, devices] = await Promise.all([
      this.condos.find(),
      this.units.find(),
      this.meters.find(),
      this.db.query(
        `SELECT d.id, d.external_id, d.name, d.kind, c.settings->'batch'->>'vertical' AS vertical, c.provider_code AS provider
           FROM devices d LEFT JOIN provider_connections c ON c.id = d.connection_id`,
      ) as Promise<DeviceRow[]>,
    ]);

    const condoById = new Map(condos.map((c) => [c.id, c]));
    const condoByName = new Map<string, Condominium>();
    for (const c of condos) {
      if (c.groupName) condoByName.set(norm(c.groupName), c);
    }
    for (const c of condos) condoByName.set(norm(c.name), c);
    const unitByKey = new Map(units.map((u) => [unitKey(u.condominiumId, u), u]));
    const unitById = new Map(units.map((u) => [u.id, u]));
    const deviceById = new Map(devices.map((d) => [d.id, d]));
    const devicesByExt = new Map<string, DeviceRow[]>();
    for (const d of devices) devicesByExt.set(d.external_id, [...(devicesByExt.get(d.external_id) ?? []), d]);
    const meterById = new Map(meters.map((m) => [m.id, m]));
    const meterByDevice = new Map(meters.filter((m) => m.deviceId).map((m) => [m.deviceId!, m]));
    const meterByCode = new Map(meters.map((m) => [norm(m.code), m]));

    const out: MeterAssignResultRow[] = [];
    let created = 0;
    let updated = 0;
    let condosCreated = 0;
    let unitsCreated = 0;
    const touchedDevices = new Set<string>();
    const willCreate = dto.rows.filter((r) => !r.meterId).length;
    if (!dry && willCreate) await this.tenants.assertLimit('maxMeters', this.countNew(dto.rows, meterById, meterByDevice, meterByCode, deviceById, devicesByExt));

    for (const [i, row] of dto.rows.entries()) {
      const line = i + 1;
      try {
        // ---- dispositivo e medidor
        let device: DeviceRow | undefined;
        if (row.deviceId) {
          device = deviceById.get(row.deviceId);
          if (!device) throw new Error('Dispositivo não encontrado');
        } else if (row.deviceExternalId?.trim()) {
          const found = devicesByExt.get(row.deviceExternalId.trim()) ?? [];
          if (found.length > 1) throw new Error(`Há ${found.length} dispositivos com o id ${row.deviceExternalId} (integrações diferentes)`);
          device = found[0];
          if (!device && !row.code && !row.meterId) throw new Error(`Dispositivo ${row.deviceExternalId} não encontrado nas integrações`);
        }
        let meter: Meter | undefined;
        if (row.meterId) {
          meter = meterById.get(row.meterId);
          if (!meter) throw new Error('Medidor não encontrado');
        }
        meter ??= device ? meterByDevice.get(device.id) : undefined;
        const code = (row.code?.trim() || device?.external_id || '').slice(0, 100);
        if (!meter && code) {
          const byCode = meterByCode.get(norm(code));
          if (byCode && device && byCode.deviceId && byCode.deviceId !== device.id) {
            throw new Error(`O código ${code} já é de outro medidor, ligado a outro dispositivo`);
          }
          meter = byCode;
        }
        if (!meter && !code) throw new Error('Informe o dispositivo ou o código do medidor');
        // Medidor lido em campo que ganhou telemetria: o dispositivo interno dá lugar ao da integração.
        if (meter?.deviceId && device && device.id !== meter.deviceId && deviceById.get(meter.deviceId)?.provider === FIELD_PROVIDER) meter.deviceId = null;
        if (meter && device && meter.deviceId && meter.deviceId !== device.id) {
          throw new Error(`O medidor ${meter.code} já está ligado a outro dispositivo`);
        }
        if (device && meter?.deviceId !== device.id) {
          const other = meterByDevice.get(device.id);
          if (other && other !== meter) throw new Error(`O dispositivo já está no medidor ${other.code}`);
        }

        const isNew = !meter;
        const name = (row.name?.trim() || meter?.name || device?.name || code).slice(0, 200);
        const utility = row.utility ?? meter?.utility ?? (device?.vertical === 'energy' ? MeterUtility.ENERGY : MeterUtility.WATER);
        const m: Meter =
          meter ??
          this.meters.create({
            code,
            name,
            utility,
            unit: utility === MeterUtility.ENERGY ? 'kWh' : 'm3',
            deviceId: device?.id ?? null,
            multiplier: 1,
            active: true,
            settings: {},
          });
        const before = JSON.stringify([m.name, m.utility, m.deviceId, m.unitId, m.groupName, m.consumerUnit, m.settings?.mainMeter ?? false]);
        if (!isNew) {
          if (row.name?.trim()) m.name = name;
          if (row.utility) m.utility = row.utility;
          if (device && !m.deviceId) m.deviceId = device.id;
        }
        if (row.mainMeter !== undefined) m.settings = { ...m.settings, mainMeter: row.mainMeter };

        // ---- condomínio
        let condo: Condominium | undefined;
        let newCondo = false;
        if (row.condominiumId) {
          condo = condoById.get(row.condominiumId);
          if (!condo) throw new Error('Condomínio não encontrado');
        } else if (row.condominiumName?.trim()) {
          const cname = row.condominiumName.trim();
          condo = condoByName.get(norm(cname));
          if (!condo) {
            newCondo = true;
            condo = dry
              ? ({ id: `new:${norm(cname)}`, name: cname, groupName: cname } as Condominium)
              : await this.condos.save(this.condos.create({ name: cname, groupName: cname }));
            condosCreated++;
            condoById.set(condo.id, condo);
            condoByName.set(norm(cname), condo);
          }
        }

        let unit: Unit | undefined;
        let newUnit = false;
        if (condo) {
          const u = unitOf(row, name);
          const key = unitKey(condo.id, u);
          unit = unitByKey.get(key);
          if (!unit) {
            newUnit = true;
            unit = dry
              ? ({ id: `new:${key}`, condominiumId: condo.id, ...u } as Unit)
              : await this.units.save(this.units.create({ condominiumId: condo.id, ...u }));
            unitsCreated++;
            unitByKey.set(key, unit);
            unitById.set(unit.id, unit);
          }
          m.unitId = unit.id;
          m.groupName = condo.groupName ?? condo.name;
          m.consumerUnit = unitLabel(unit);
        } else if (row.condominiumId === null) {
          m.unitId = null;
        }

        // Condomínio com tipo fixo (ex.: gás): o medidor segue o condomínio, mesmo que a planilha diga outro.
        // O banco também garante isso (gatilho trg_meters_condo_utility); aqui só deixa a resposta coerente.
        const fixed = m.unitId ? condoById.get(unitById.get(m.unitId)?.condominiumId ?? '')?.meterUtility : null;
        if (fixed) m.utility = fixed;
        m.unit = m.utility === MeterUtility.ENERGY ? 'kWh' : 'm3';

        const after = JSON.stringify([m.name, m.utility, m.deviceId, m.unitId, m.groupName, m.consumerUnit, m.settings?.mainMeter ?? false]);
        const status = isNew ? 'create' : before === after ? 'unchanged' : 'update';
        if (!dry && status !== 'unchanged') {
          const saved = await this.meters.save(m);
          meterById.set(saved.id, saved);
        }
        if (isNew) {
          meterByCode.set(norm(m.code), m);
          created++;
        } else if (status === 'update') updated++;
        if (m.deviceId) {
          meterByDevice.set(m.deviceId, m);
          if (deviceById.get(m.deviceId)?.kind !== DeviceKind.METER) touchedDevices.add(m.deviceId);
        }
        const cur = m.unitId ? unitById.get(m.unitId) : undefined;
        const curCondo = cur ? condoById.get(cur.condominiumId) : undefined;
        out.push({
          line,
          status,
          meterCode: m.code,
          meterName: m.name,
          condominium: curCondo?.name ?? null,
          unit: cur ? unitLabel(cur) : null,
          newCondominium: newCondo || undefined,
          newUnit: newUnit || undefined,
        });
      } catch (e) {
        out.push({ line, status: 'error', message: (e as Error).message });
      }
    }

    if (!dry && touchedDevices.size) {
      await this.db.query(`UPDATE devices SET kind = $1 WHERE id = ANY($2::uuid[])`, [DeviceKind.METER, [...touchedDevices]]);
    }
    return {
      dryRun: dry,
      created,
      updated,
      unchanged: out.filter((r) => r.status === 'unchanged').length,
      errors: out.filter((r) => r.status === 'error').length,
      condosCreated,
      unitsCreated,
      rows: out,
    };
  }

  /** Quantos medidores novos o lote cria (para o limite do plano). */
  private countNew(
    rows: MeterAssignRowDto[],
    byId: Map<string, Meter>,
    byDevice: Map<string, Meter>,
    byCode: Map<string, Meter>,
    deviceById: Map<string, DeviceRow>,
    devicesByExt: Map<string, DeviceRow[]>,
  ) {
    let n = 0;
    for (const r of rows) {
      if (r.meterId && byId.has(r.meterId)) continue;
      const d = r.deviceId ? deviceById.get(r.deviceId) : r.deviceExternalId ? devicesByExt.get(r.deviceExternalId.trim())?.[0] : undefined;
      if (d && byDevice.has(d.id)) continue;
      const code = r.code?.trim() || d?.external_id;
      if (code && byCode.has(norm(code))) continue;
      n++;
    }
    if (n > 5000) throw new BadRequestException('Lote grande demais');
    return n;
  }
}

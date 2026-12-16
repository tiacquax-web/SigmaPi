import { AlertSeverity, DeviceKind, DeviceStatus, Metrics } from '../../../../common/enums.js';
import { parseFlexibleDate } from '../../../../common/utils/dates.js';
import { APP_TIMEZONE } from '../../../../common/utils/timezone.js';
import { NormalizedAlarm, NormalizedDevice, NormalizedReading, ProviderHealth } from '../../provider-adapter.interface.js';
import { toNumber } from '../tim/spc-mapper.js';
import { MetamSettings, unitKey } from './metam-settings.js';

type Rec = Record<string, unknown>;

const str = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : String(v).trim() || undefined);
/** Tira o ruído de ponto flutuante das conversões (2.79 × 100 = 278.99999999999994). */
const round = (n: number) => Math.round(n * 1e6) / 1e6;
const recs = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter((x): x is Rec => !!x && typeof x === 'object') : []);

/** Identificadores no SigmaPi: o local e cada entrada viram dispositivos próprios. */
export const metamIds = {
  location: (locationId: unknown) => `loc-${locationId}`,
  analog: (locationId: unknown, inputId: unknown) => `loc-${locationId}-ai-${inputId}`,
  digital: (locationId: unknown, inputId: unknown) => `loc-${locationId}-di-${inputId}`,
};

/** Um item da listagem de locais (GET /last-report/). */
export interface MetamLocation {
  id: number;
  name: string;
  clientId: number | null;
  clientName: string | null;
  imei: string | null;
  lastReport: Date | null;
  raw: Rec;
}

export function parseLocations(payload: unknown, s: MetamSettings): { items: MetamLocation[]; nextPage: number | null } {
  const p = (payload ?? {}) as Rec;
  const only = new Set(s.filters.locations.map(Number));
  const clients = new Set(s.filters.clients.map(Number));
  const items: MetamLocation[] = [];
  for (const r of recs(p.data)) {
    const id = toNumber(r.installation_location_id);
    if (id === null) continue;
    const clientId = toNumber(r.client_id);
    if (only.size && !only.has(id)) continue;
    if (clients.size && (clientId === null || !clients.has(clientId))) continue;
    items.push({
      id,
      name: str(r.installation_location_description) ?? `Local ${id}`,
      clientId,
      clientName: str(r.client_name) ?? null,
      imei: str(r.imei) ?? null,
      lastReport: parseFlexibleDate(r.last_report, s.timezone || APP_TIMEZONE),
      raw: r,
    });
  }
  const next = toNumber(p.next_page);
  return { items, nextPage: next !== null && next > 0 ? next : null };
}

function statusOf(raw: Rec): DeviceStatus | undefined {
  if (raw.communicating_equipment === false) return DeviceStatus.OFFLINE;
  if (raw.communicating_equipment === true) return DeviceStatus.ONLINE;
  return undefined;
}

/** Dispositivo do local (equipamento), só com o que vem na listagem. */
export function locationDevice(loc: MetamLocation): NormalizedDevice {
  const r = loc.raw;
  const status = statusOf(r);
  return {
    externalId: metamIds.location(loc.id),
    name: loc.name,
    kind: DeviceKind.GATEWAY,
    ...(status ? { status } : {}),
    location: { site: loc.clientName ?? undefined },
    metadata: {
      provider: 'metam',
      locationId: loc.id,
      clientId: loc.clientId,
      clientName: loc.clientName,
      imei: loc.imei,
      model: str(r.model_name) ?? null,
      operator: str(r.operator_name) ?? null,
      metamStatus: str(r.status) ?? null,
      virtual: r.is_virtual === true,
      outputs: recs(r.equipment_outputs).map((o) => ({ description: str(o.description) ?? null, on: o.status === true })),
    },
  };
}

export interface DetailResult {
  devices: NormalizedDevice[];
  readings: NormalizedReading[];
  /** Entradas cuja unidade não tem métrica conhecida (gravadas como `analog`). */
  unknownUnits: string[];
}

/**
 * Detalhe do último envio de um local (GET /last-report/{id}).
 * - Entradas analógicas: nível (%, cm, m, mca), pressão, temperatura, vazão. Uma entrada de
 *   nível vira um dispositivo do tipo reservatório, pronto para ser ligado a um reservatório.
 * - Entradas digitais: com unidade de volume (m³, L) o contador de pulsos vira o totalizador
 *   (`volume`, em m³); o estado (ligado/desligado, boia, bomba) vira a métrica `status` (1/0).
 * - Sinal do equipamento: métrica `signal` no dispositivo do local.
 */
export function mapLocationDetail(payload: unknown, loc: MetamLocation, s: MetamSettings): DetailResult {
  const p = (payload ?? {}) as Rec;
  const tz = s.timezone || APP_TIMEZONE;
  const devices: NormalizedDevice[] = [];
  const readings: NormalizedReading[] = [];
  const unknownUnits = new Set<string>();
  const locId = metamIds.location(loc.id);
  const name = str(p.installation_location_description) ?? loc.name;
  const status = statusOf(p);

  devices.push({
    externalId: locId,
    name,
    kind: DeviceKind.GATEWAY,
    ...(status ? { status } : {}),
    metadata: {
      provider: 'metam',
      locationId: loc.id,
      imei: str(p.imei) ?? loc.imei,
      firmware: str(p.firmware_version) ?? null,
      sla: toNumber(p.sla),
      outputs: recs(p.equipment_outputs).map((o) => ({ description: str(o.description) ?? null, on: o.status === true })),
    },
  });
  const lastAt = parseFlexibleDate(p.last_report_date, tz);
  const signal = toNumber(p.signal_power);
  if (lastAt && signal !== null) readings.push({ externalDeviceId: locId, time: lastAt, metric: Metrics.SIGNAL, value: signal, unit: null });
  // Saídas (relés: bomba, válvula) ligadas = 1, desligadas = 0.
  if (lastAt) {
    recs(p.equipment_outputs).forEach((o, i) => {
      if (typeof o.status === 'boolean') readings.push({ externalDeviceId: locId, time: lastAt, metric: `relay_${i + 1}`, value: o.status ? 1 : 0, unit: null });
    });
  }

  for (const input of recs(p.analogic_inputs)) {
    if (input.id === undefined || input.id === null) continue;
    const unit = str(input.unit) ?? '';
    const rule = s.unitMetrics[unitKey(unit)];
    if (!rule) unknownUnits.add(unit || '(sem unidade)');
    const isLevel = rule?.metric === Metrics.LEVEL_PERCENT || rule?.metric === Metrics.LEVEL_CM;
    const id = metamIds.analog(loc.id, input.id);
    const label = str(input.description) ?? `Entrada analógica ${str(input.channel) ?? input.id}`;
    devices.push({
      externalId: id,
      name: `${name} · ${label}`,
      kind: isLevel ? DeviceKind.RESERVOIR : DeviceKind.OTHER,
      ...(status ? { status } : {}),
      metadata: {
        provider: 'metam',
        locationId: loc.id,
        parentExternalId: locId,
        input: 'analog',
        inputId: input.id,
        channel: toNumber(input.channel),
        measurementUnit: unit || null,
        signal: str(input.signal_description) ?? null,
      },
    });
    for (const rep of recs(input.reports)) {
      const time = parseFlexibleDate(rep.report_date, tz);
      const v = toNumber(rep.value);
      if (!time || v === null) continue;
      readings.push({
        externalDeviceId: id,
        time,
        metric: rule?.metric ?? 'analog',
        value: rule?.factor ? round(v * rule.factor) : v,
        unit: rule ? (rule.unit ?? (unit || null)) : unit || null,
        raw: { ...rep, unit, inputId: input.id },
      });
    }
  }

  for (const input of recs(p.digital_inputs)) {
    if (input.id === undefined || input.id === null) continue;
    const logic = (input.logic_entry && typeof input.logic_entry === 'object' ? input.logic_entry : {}) as Rec;
    const unit = str(logic.unit) ?? '';
    const factor = s.volumeUnits[unitKey(unit)];
    const id = metamIds.digital(loc.id, input.id);
    const label = str(input.description) ?? str(logic.description) ?? `Entrada digital ${str(input.channel) ?? input.id}`;
    devices.push({
      externalId: id,
      name: `${name} · ${label}`,
      kind: factor !== undefined ? DeviceKind.METER : DeviceKind.OTHER,
      ...(status ? { status } : {}),
      metadata: {
        provider: 'metam',
        locationId: loc.id,
        parentExternalId: locId,
        input: 'digital',
        inputId: input.id,
        channel: toNumber(input.channel),
        logicEntry: str(logic.description) ?? null,
        measurementUnit: unit || null,
      },
    });
    for (const rep of recs(input.reports)) {
      const time = parseFlexibleDate(rep.report_date, tz);
      if (!time) continue;
      const pulse = toNumber(rep.pulse);
      if (factor !== undefined && pulse !== null) {
        readings.push({ externalDeviceId: id, time, metric: Metrics.VOLUME, value: round(pulse * factor), unit: 'm³', raw: { ...rep, unit, inputId: input.id } });
      }
      if (typeof rep.status === 'boolean') {
        readings.push({ externalDeviceId: id, time, metric: 'status', value: rep.status ? 1 : 0, unit: null });
      }
    }
  }
  return { devices, readings, unknownUnits: [...unknownUnits] };
}

export function severityOf(v: unknown, s: MetamSettings): AlertSeverity {
  const k = String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
  return s.alertSeverity[k] ?? AlertSeverity.WARNING;
}

/**
 * Alertas recebidos (GET /location/received-alerts). A listagem não traz o id do local, só o
 * nome dele e o do cliente: o local é achado por (cliente, nome) na listagem de locais.
 * Devolve também se a página já chegou em alertas anteriores a `since`.
 */
export function mapAlerts(
  payload: unknown,
  locations: MetamLocation[],
  s: MetamSettings,
  since: Date | null,
): { alarms: NormalizedAlarm[]; reachedOld: boolean; unmatched: number; nextPage: number | null } {
  const p = (payload ?? {}) as Rec;
  const key = (client: unknown, loc: unknown) => `${String(client ?? '').trim().toLowerCase()}|${String(loc ?? '').trim().toLowerCase()}`;
  const byName = new Map<string, MetamLocation>();
  const byLocName = new Map<string, MetamLocation | null>();
  for (const l of locations) {
    byName.set(key(l.clientName, l.name), l);
    const n = l.name.trim().toLowerCase();
    byLocName.set(n, byLocName.has(n) ? null : l); // nome repetido entre clientes: ambíguo
  }
  const alarms: NormalizedAlarm[] = [];
  let reachedOld = false;
  let unmatched = 0;
  for (const r of recs(p.data)) {
    const time = parseFlexibleDate(r.date, s.timezone || APP_TIMEZONE);
    if (!time) continue;
    if (since && time < since) {
      reachedOld = true;
      continue;
    }
    const locName = r.installation_location_description;
    const loc = byName.get(key(r.client_name, locName)) ?? byLocName.get(String(locName ?? '').trim().toLowerCase()) ?? null;
    if (!loc) {
      unmatched++;
      continue;
    }
    const description = str(r.description) ?? 'Alerta da Metam';
    const status = str(r.last_status);
    alarms.push({
      externalDeviceId: metamIds.location(loc.id),
      code: `metam_${str(r.alert_uid) ?? str(r.id) ?? 'alerta'}`.slice(0, 50),
      severity: severityOf(r.severity, s),
      message: `${description}${status && status !== 'new' ? ` (situação na Metam: ${STATUS_LABEL[status] ?? status})` : ''}`.slice(0, 1000),
      time,
      ...(status === 'normalized' || status === 'finished' ? { resolved: true } : {}),
      raw: r,
    });
  }
  const next = toNumber(p.next_page);
  return { alarms, reachedOld, unmatched, nextPage: next !== null && next > 0 ? next : null };
}

const STATUS_LABEL: Record<string, string> = { new: 'novo', pending: 'pendente', normalized: 'normalizado', finished: 'encerrado' };

/** GET /healthy_check: 200 = no ar. */
export function mapHealth(httpStatus: number, body: unknown, now = new Date()): ProviderHealth {
  const ok = httpStatus >= 200 && httpStatus < 300;
  const detail = body && typeof body === 'object' ? JSON.stringify(body).slice(0, 200) : str(body);
  return {
    status: ok ? 'ok' : httpStatus >= 500 ? 'down' : 'degraded',
    checkedAt: now.toISOString(),
    message: ok ? null : `Health check da Metam respondeu HTTP ${httpStatus}${detail ? `: ${detail}` : ''}`,
  };
}

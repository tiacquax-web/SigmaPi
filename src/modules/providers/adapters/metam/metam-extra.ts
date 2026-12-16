import { Metrics } from '../../../../common/enums.js';
import { parseFlexibleDate } from '../../../../common/utils/dates.js';
import { APP_TIMEZONE } from '../../../../common/utils/timezone.js';
import { NormalizedAlarm, NormalizedDevice, NormalizedReading, NormalizedReservoir } from '../../provider-adapter.interface.js';
import { toNumber } from '../tim/spc-mapper.js';
import { MetamLocation, metamIds, severityOf } from './metam-mapper.js';
import { MetamSettings, unitKey } from './metam-settings.js';

/**
 * O que a Metam oferece além do último envio: supervisório (widgets de reservatório com
 * capacidade, faixas, tendência e consumo), cadastro do equipamento e das entradas, regras de
 * alerta, alertas por local (com a data em que normalizaram) e o histórico de envios.
 */

type Rec = Record<string, unknown>;
const str = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : String(v).trim() || undefined);
const recs = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter((x): x is Rec => !!x && typeof x === 'object') : []);
const obj = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {});
const round = (n: number, d = 6) => Math.round(n * 10 ** d) / 10 ** d;
const positive = (v: unknown) => {
  const n = toNumber(v);
  return n !== null && n > 0 ? n : null;
};

/** Troca {id}/{imei} de uma rota configurada. */
export function fillPath(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => encodeURIComponent(String(vars[k] ?? '')));
}

/** Uma entrada analógica de um local, conhecida pelo canal (o supervisório cita "input4a20_<canal>"). */
export interface MetamChannel {
  inputId: number;
  unit: string;
  description: string | null;
  capacityLiters: number | null;
  /** Altura do reservatório na unidade da entrada (ex.: metros de coluna d'água). */
  height: number | null;
}

/** locationId -> canal -> entrada. */
export type ChannelMap = Map<number, Map<number, MetamChannel>>;

export function rememberChannel(map: ChannelMap, locationId: number, channel: number, info: Partial<MetamChannel> & { inputId: number }): void {
  const byChannel = map.get(locationId) ?? new Map<number, MetamChannel>();
  const prev = byChannel.get(channel);
  byChannel.set(channel, {
    inputId: info.inputId,
    unit: info.unit ?? prev?.unit ?? '',
    description: info.description ?? prev?.description ?? null,
    capacityLiters: info.capacityLiters ?? prev?.capacityLiters ?? null,
    height: info.height ?? prev?.height ?? null,
  });
  map.set(locationId, byChannel);
}

/** Canais das entradas que vêm no detalhe do último envio. */
export function channelsFromDetail(payload: unknown, locationId: number, map: ChannelMap): void {
  for (const input of recs(obj(payload).analogic_inputs)) {
    const id = toNumber(input.id);
    const ch = toNumber(input.channel);
    if (id === null || ch === null) continue;
    rememberChannel(map, locationId, ch, { inputId: id, unit: str(input.unit) ?? '', description: str(input.description) ?? null });
  }
}

/** "input4a20_2" -> 2. */
export function channelOf(field: unknown): number | null {
  const m = String(field ?? '').match(/^input4a20_(\d+)$/i);
  return m ? Number(m[1]) : null;
}

/** Cadastro das entradas analógicas (GET /equipment/{imei}/analogic-input). */
export function mapAnalogConfig(payload: unknown, locationId: number, map: ChannelMap): NormalizedDevice[] {
  const devices: NormalizedDevice[] = [];
  for (const input of recs(payload)) {
    const id = toNumber(input.id);
    const ch = toNumber(input.channel);
    if (id === null || ch === null) continue;
    const unit = str(obj(input.unit).description) ?? '';
    const capacityLiters = positive(input.reservoir_capacity_in_liters);
    const height = positive(input.reservoir_height);
    rememberChannel(map, locationId, ch, { inputId: id, unit, description: str(input.description) ?? null, capacityLiters, height });
    const measured = obj(obj(input.what_is_measured).name);
    devices.push({
      externalId: metamIds.analog(locationId, id),
      metadata: {
        inputConfig: {
          minValue: toNumber(input.min_value),
          maxValue: toNumber(input.max_value),
          reverse: toNumber(input.reverse),
          signal: str(obj(input.signal_4a20).description) ?? null,
          measures: str(measured.pt) ?? str(measured.en) ?? null,
          usedForConsumption: input.used_for_consumption === true,
          reservoirHeight: height,
          reservoirCapacityLiters: capacityLiters,
          prefix: str(input.prefix) ?? null,
        },
      },
    });
  }
  return devices;
}

/** Cadastro do equipamento (GET /equipment/{imei}) no dispositivo do local. */
export function mapEquipment(payload: unknown, locationId: number): NormalizedDevice {
  const p = obj(payload);
  return {
    externalId: metamIds.location(locationId),
    metadata: {
      equipment: {
        id: toNumber(p.id),
        manufacturer: str(obj(p.manufacturer).name) ?? null,
        model: str(obj(p.model).name) ?? null,
        operator: str(obj(p.operator).name) ?? null,
        simCard: str(p.sim_card_number) ?? null,
        active: p.active !== false,
        hasRelay: p.has_relay === true,
        maintenance: p.maintenance_period === true,
        maintenanceUntil: str(p.maintenance_period_expires_at) ?? null,
        virtual: p.is_virtual === true,
        timezone: str(p.timezone) ?? null,
        acquisition: str(p.acquisition_type) ?? null,
        communicationPlanId: toNumber(p.communication_plan_id),
      },
    },
  };
}

export interface MetamRule {
  id: number;
  description: string;
  severity: string | null;
  imei: string | null;
  widgetId: number | null;
  reservoirType: string | null;
  active: boolean;
}

/** Regras de alerta (GET /alert), agrupadas pelo local (achado pelo IMEI do equipamento). */
export function mapAlertRules(payload: unknown, locations: MetamLocation[]): { byLocation: Map<number, MetamRule[]>; nextPage: number | null } {
  const p = obj(payload);
  const byImei = new Map(locations.filter((l) => l.imei).map((l) => [l.imei!.toUpperCase(), l]));
  const byLocation = new Map<number, MetamRule[]>();
  for (const r of recs(p.data)) {
    const id = toNumber(r.id);
    const imei = str(r.equipment_imei) ?? null;
    const loc = imei ? byImei.get(imei.toUpperCase()) : undefined;
    if (id === null || !loc) continue;
    const list = byLocation.get(loc.id) ?? [];
    list.push({
      id,
      description: str(r.description) ?? `Regra ${id}`,
      severity: str(r.severity) ?? null,
      imei,
      widgetId: toNumber(r.widget_id),
      reservoirType: str(r.reservoir_alert_type) ?? null,
      active: r.active !== false,
    });
    byLocation.set(loc.id, list);
  }
  const next = toNumber(p.next_page);
  return { byLocation, nextPage: next !== null && next > 0 ? next : null };
}

const RES_STATUS: Record<string, string> = {
  danger: 'critical',
  critical: 'critical',
  alert: 'low',
  low: 'low',
  normal: 'normal',
  maximum: 'high',
  maximum_alert: 'high',
  high: 'high',
  overflow: 'overflow',
};

export interface SupervisoryResult {
  reservoirs: NormalizedReservoir[];
  /** widget -> dispositivo do sensor (para ligar os alertas de reservatório ao sensor). */
  widgetDevices: Map<number, string>;
  /** Widgets de reservatório cujo canal ainda não é conhecido (aparecem na próxima coleta). */
  pending: number;
}

/**
 * Detalhe de um supervisório (GET /supervisory/{id}). Cada widget "reservoir" vira um
 * reservatório: capacidade, altura (valor máximo), faixas (crítico, baixo, alto, transbordo,
 * em % quando status_by_percentage), nível, tendência e consumo do dia. Os widgets de gráfico
 * "consumption_by_level" do mesmo sensor trazem o consumo hora a hora de hoje.
 */
export function mapSupervisory(
  payload: unknown,
  supervisoryId: number,
  channels: ChannelMap,
  locations: Map<number, MetamLocation>,
  s: MetamSettings,
  now = new Date(),
): SupervisoryResult {
  const p = obj(payload);
  const tz = s.timezone || APP_TIMEZONE;
  const widgets = recs(p.widgets);
  const reservoirs: NormalizedReservoir[] = [];
  const widgetDevices = new Map<number, string>();
  let pending = 0;

  const consumption = new Map<string, Rec>();
  for (const w of widgets) {
    const ws = obj(w.widget_settings);
    if (str(obj(ws.settings).calculation_type) !== 'consumption_by_level') continue;
    consumption.set(`${toNumber(ws.location_id)}|${String(ws.field)}`, obj(w.data));
  }

  for (const w of widgets) {
    if (str(w.widget_type) !== 'reservoir') continue;
    const ws = obj(w.widget_settings);
    const set = obj(ws.settings);
    const data = obj(w.data);
    const locId = toNumber(ws.location_id);
    const ch = channelOf(ws.field);
    const widgetId = toNumber(w.id);
    if (locId === null || ch === null) continue;
    const chan = channels.get(locId)?.get(ch);
    if (!chan) {
      pending++;
      continue;
    }
    const externalDeviceId = metamIds.analog(locId, chan.inputId);
    if (widgetId !== null) widgetDevices.set(widgetId, externalDeviceId);
    const loc = locations.get(locId);

    const unit = str(data.unit) ?? chan.unit;
    const rule = s.unitMetrics[unitKey(unit)];
    const maxValue = positive(set.maximum_value) ?? chan.height;
    const heightCm = rule?.metric === Metrics.LEVEL_CM && maxValue ? round(maxValue * (rule.factor ?? 1), 3) : null;
    const byPct = set.status_by_percentage !== false;
    const asPct = (v: unknown) => {
      const n = toNumber(v);
      if (n === null) return null;
      if (byPct) return n;
      return maxValue ? round((n / maxValue) * 100, 2) : null;
    };
    const hourly = consumption.get(`${locId}|${String(ws.field)}`);

    reservoirs.push({
      externalDeviceId,
      name: chan.description ?? str(w.description) ?? `Reservatório ${widgetId ?? ''}`.trim(),
      groupName: loc?.name ?? null,
      capacityLiters: positive(set.reservoir_capacity_in_liters) ?? chan.capacityLiters,
      heightCm,
      thresholds: {
        criticalPercent: asPct(set.danger_value),
        lowPercent: asPct(set.alert_value),
        highPercent: asPct(set.maximum_alert_value),
        overflowPercent: asPct(set.overflow_value),
      },
      labels: {
        critical: str(set.danger_description) ?? null,
        low: str(set.alert_description) ?? null,
        high: str(set.maximum_alert_description) ?? null,
        overflow: str(set.overflow_description) ?? null,
      },
      fireReservePercent: set.has_fire_reserve === true ? toNumber(set.fire_reserve_percentage) : null,
      create: s.reservoirs.autoCreate,
      sync: s.reservoirs.sync,
      live: {
        provider: 'metam',
        widgetId,
        supervisoryId,
        supervisoryName: str(p.description) ?? null,
        percentage: toNumber(data.percentage),
        value: toNumber(data.value),
        unit: unit || null,
        status: RES_STATUS[str(data.status) ?? ''] ?? str(data.status) ?? null,
        metamStatus: str(data.status) ?? null,
        trend: str(data.reservoir_trend) ?? null,
        dailyConsumption: toNumber(data.daily_consumption),
        consumptionUnit: str(hourly?.unit) ?? 'm³',
        hourlyConsumption: recs(hourly?.chart_data)
          .map((x) => ({ time: parseFlexibleDate(x.datetime, tz)?.toISOString() ?? null, value: toNumber(x.value) }))
          .filter((x) => x.time && x.value !== null),
        usagePercentage: toNumber(data.usage_percentage),
        fireReserveFillPercentage: toNumber(data.fire_reserve_fill_percentage),
        usableFillPercentage: toNumber(data.usable_fill_percentage),
        communicating: w.communicating_equipment !== false,
        onAlert: w.equipment_on_alert === true,
        lastReport: parseFlexibleDate(w.last_report, tz)?.toISOString() ?? null,
        alertWithoutCommunication: set.alert_without_communication === true,
        delayedCommunicationAlertMinutes: toNumber(ws.delayed_communication_alert_in_minutes),
        updatedAt: now.toISOString(),
      },
    });
  }
  return { reservoirs, widgetDevices, pending };
}

/**
 * Histórico de envios de um local (GET /last-report/list-event/{id}). Cada evento traz o valor
 * de cada entrada analógica numa chave "<descrição> (<canal>)" e o estado dos relés.
 */
export function mapEvents(payload: unknown, locationId: number, channels: ChannelMap, s: MetamSettings): NormalizedReading[] {
  const tz = s.timezone || APP_TIMEZONE;
  const readings: NormalizedReading[] = [];
  const byChannel = channels.get(locationId);
  for (const ev of recs(obj(payload).events)) {
    const time = parseFlexibleDate(ev.timestamp_dispositivo, tz) ?? parseFlexibleDate(ev.data_hora_dispositivo, tz);
    if (!time) continue;
    for (const [key, raw] of Object.entries(ev)) {
      const m = key.match(/\((\d+)\)\s*$/);
      if (!m) continue;
      const chan = byChannel?.get(Number(m[1]));
      const v = toNumber(raw);
      if (!chan || v === null) continue;
      const rule = s.unitMetrics[unitKey(chan.unit)];
      readings.push({
        externalDeviceId: metamIds.analog(locationId, chan.inputId),
        time,
        metric: rule?.metric ?? 'analog',
        value: rule?.factor ? round(v * rule.factor) : v,
        unit: rule ? (rule.unit ?? (chan.unit || null)) : chan.unit || null,
      });
    }
    const relays = Array.isArray(ev.rele) ? ev.rele : [];
    relays.forEach((r, i) => {
      const v = toNumber(r);
      if (v !== null) readings.push({ externalDeviceId: metamIds.location(locationId), time, metric: `relay_${i + 1}`, value: v ? 1 : 0, unit: null });
    });
  }
  return readings;
}

const DONE = new Set(['normalized', 'finished']);

/**
 * Alertas recebidos de um local (GET /location/{id}/received-alerts). O id de cada alerta é o
 * da regra; quando a regra é de um widget de reservatório, o alerta vai para o sensor. Alertas
 * normalizados na Metam encerram o alerta no SigmaPi.
 */
export function mapLocationAlerts(
  payload: unknown,
  loc: MetamLocation,
  ruleWidget: Map<number, number | null>,
  widgetDevices: Map<number, string>,
  s: MetamSettings,
  since: Date | null,
): NormalizedAlarm[] {
  const tz = s.timezone || APP_TIMEZONE;
  const out: NormalizedAlarm[] = [];
  for (const r of recs(obj(payload).received_alerts)) {
    const time = parseFlexibleDate(r.date, tz);
    if (!time) continue;
    const status = str(r.last_status) ?? 'new';
    const resolved = DONE.has(status);
    const normalizedAt = parseFlexibleDate(r.normalized_at, tz);
    const ref = resolved ? (normalizedAt ?? time) : time;
    if (since && ref < since) continue;
    const ruleId = toNumber(r.id);
    const widget = ruleId !== null ? ruleWidget.get(ruleId) : null;
    const device = (widget !== null && widget !== undefined ? widgetDevices.get(widget) : undefined) ?? metamIds.location(loc.id);
    out.push({
      externalDeviceId: device,
      code: `metam_${str(r.alert_uuid) ?? str(r.alert_uid) ?? str(r.id) ?? 'alerta'}`.slice(0, 50),
      severity: severityOf(r.severity, s),
      message: `${str(r.description) ?? 'Alerta da Metam'} (${loc.name})`.slice(0, 1000),
      time,
      resolved,
      raw: r,
    });
  }
  return out;
}

import { DeviceKind, Metrics } from '../../../../common/enums.js';
import { zonedToUtc } from '../../../../common/utils/dates.js';
import {
  NormalizedAlarm,
  NormalizedDevice,
  NormalizedReading,
  ProviderHealth,
  ProviderHealthStatus,
} from '../../provider-adapter.interface.js';
import { getPath } from '../payload-mapper.js';
import { SpcAlarmKind, SpcSettings } from './spc-settings.js';

type Rec = Record<string, unknown>;

/** Números da SPC Manager vêm como texto ("10.00"); aceita também "1.234,56". */
export function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const s = v.trim();
    const normalized = /,\d+$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s;
    const n = Number(normalized);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** "UTC-3" -> -180 (minutos). "UTC+05:30" -> 330. Sem região reconhecível: null. */
export function parseRegion(region: unknown): number | null {
  const r = String(region ?? '').trim();
  if (/^(UTC|GMT)$/i.test(r)) return 0;
  const m = r.match(/^(?:UTC|GMT)\s*([+-])(\d{1,2})(?::?(\d{2}))?$/i);
  if (!m) return null;
  const mins = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === '-' ? -mins : mins;
}

/** "AAAA-MM-DD" + "HH:MM" no fuso da resposta. */
export function spcTime(date: unknown, hour: unknown, offsetMin: number | null, tz: string): Date | null {
  const d = String(date ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!d) return null;
  const h = String(hour ?? '00:00').match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  const [hh, mi, ss] = h ? [+h[1], +h[2], +(h[3] ?? 0)] : [0, 0, 0];
  if (offsetMin !== null) return new Date(Date.UTC(+d[1], +d[2] - 1, +d[3], hh, mi, ss) - offsetMin * 60_000);
  return zonedToUtc(+d[1], +d[2], +d[3], hh, mi, ss, tz);
}

const str = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : String(v));

function listOf(payload: unknown, path: string): Rec[] {
  const v = path ? getPath(payload, path) : payload;
  return Array.isArray(v) ? v.filter((x): x is Rec => !!x && typeof x === 'object') : [];
}

export interface MeasurementResult {
  devices: NormalizedDevice[];
  readings: NormalizedReading[];
  /** Linhas com "0" (dia sem telemetria), ignoradas. */
  skipped: number;
}

/**
 * Resposta de `measurement-detail`: uma linha por medição do dia, com o totalizador
 * (`LeituraMecanico`). Vira a métrica `volume` (m³) ou `energy` (kWh). A leitura consolidada
 * do dia é a mais recente de cada unidade, por isso não precisa de outra chamada.
 */
export function mapMeasurements(payload: unknown, s: SpcSettings, tz: string, onlyUnits: string[] = []): MeasurementResult {
  const f = s.fields;
  const offset = parseRegion(getPath(payload, f.region));
  const only = new Set(onlyUnits);
  const devices = new Map<string, NormalizedDevice>();
  const readings: NormalizedReading[] = [];
  let skipped = 0;
  for (const rec of listOf(payload, f.list)) {
    const unitId = str(getPath(rec, f.unitId));
    if (!unitId || (only.size && !only.has(unitId))) continue;
    const unitLabel = str(getPath(rec, f.unit));
    devices.set(unitId, {
      externalId: unitId,
      name: str(getPath(rec, f.unitName)) ?? unitId,
      kind: DeviceKind.METER,
      metadata: {
        provider: 'spc-manager',
        deviceSerial: str(getPath(rec, f.deviceSerial)) ?? null,
        meterSerial: str(getPath(rec, f.meterSerial)) ?? null,
        ...(unitLabel ? { measurementUnit: unitLabel } : {}),
      },
    });
    const value = toNumber(getPath(rec, f.reading));
    const time = spcTime(getPath(rec, f.date), getPath(rec, f.hour), offset, tz);
    // Em dia sem telemetria a SPC Manager devolve "0" às 00:00: não é leitura real.
    if (value === null || value === 0 || !time) {
      skipped++;
      continue;
    }
    const metric = s.unitMetrics[(unitLabel ?? '').toLowerCase()] ?? Metrics.VOLUME;
    readings.push({
      externalDeviceId: unitId,
      time,
      metric,
      value,
      unit: unitLabel === 'm3' ? 'm³' : (unitLabel ?? null),
      raw: rec,
    });
  }
  return { devices: [...devices.values()], readings, skipped };
}

const KIND_LABEL: Record<SpcAlarmKind, string> = {
  consumption_over_limit: 'Consumo acima do limite',
  reverse_flow: 'Fluxo reverso detectado',
  other: 'Alarme da SPC Manager',
};

/** Resposta de `alarms`: listas LimiteConsumo e FluxoReverso. */
export function mapAlarms(payload: unknown, s: SpcSettings, tz: string, onlyUnits: string[] = []): NormalizedAlarm[] {
  const f = s.fields;
  const offset = parseRegion(getPath(payload, f.region));
  const only = new Set(onlyUnits);
  const out: NormalizedAlarm[] = [];
  for (const [listName, kind] of Object.entries(f.alarmLists)) {
    for (const rec of listOf(payload, listName)) {
      const unitId = str(getPath(rec, f.unitId));
      if (!unitId || (only.size && !only.has(unitId))) continue;
      const time = spcTime(getPath(rec, f.date), getPath(rec, f.hour), offset, tz);
      if (!time) continue;
      const providerCode = str(getPath(rec, f.alarmCode));
      const code = (providerCode && s.alarmCodes[providerCode]) || (kind === 'other' ? `spc_${(providerCode ?? 'alarme').toLowerCase()}` : kind);
      const unit = str(getPath(rec, f.unit));
      const u = unit === 'm3' ? 'm³' : (unit ?? '');
      const fmt = (v: unknown) => {
        const n = toNumber(v);
        return n === null ? null : `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}${u ? ` ${u}` : ''}`;
      };
      let message = str(getPath(rec, f.alarmDescription)) ?? KIND_LABEL[kind];
      const details: string[] = [];
      if (kind === 'consumption_over_limit') {
        const c = fmt(getPath(rec, f.consumption));
        const l = fmt(getPath(rec, f.limit));
        const e = fmt(getPath(rec, f.excess));
        if (c) details.push(`consumo ${c}`);
        if (l) details.push(`limite ${l}`);
        if (e) details.push(`excedente ${e}`);
      } else if (kind === 'reverse_flow') {
        const v = fmt(getPath(rec, f.volume));
        if (v) details.push(`volume no sentido contrário ${v}`);
      }
      if (details.length) message += ` (${details.join(', ')})`;
      out.push({
        externalDeviceId: unitId,
        code: code.slice(0, 50),
        severity: s.alarmSeverity[kind] ?? s.alarmSeverity.other,
        message: message.slice(0, 1000),
        time,
        raw: rec,
      });
    }
  }
  return out;
}

export function parseHealthStatus(v: unknown): ProviderHealthStatus {
  if (v === true) return 'ok';
  if (v === false) return 'down';
  const k = String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
  if (!k) return 'unknown';
  if (/^(ok|up|healthy|online|operational|operacional|pass|green|ativo|normal|available)$/.test(k)) return 'ok';
  if (/(degrad|warn|partial|instav|slow|lento|yellow|atencao)/.test(k)) return 'degraded';
  if (/(down|fail|error|erro|offline|unhealthy|critical|red|indisponivel|fora)/.test(k)) return 'down';
  return 'unknown';
}

const DEPENDENCY_LABEL: Record<string, string> = {
  platform: 'Plataforma',
  mqttBroker: 'Broker MQTT',
  database: 'Banco de dados',
  messageQueue: 'Fila de mensagens',
};

/**
 * Health check da SPC Manager: { service: { status: ok|degraded }, dependencies: { platform,
 * mqttBroker, database, messageQueue: { status: up|down, error? } } }. HTTP 503 = banco fora.
 */
export function mapHealth(payload: unknown, s: SpcSettings, httpStatus = 200, now = new Date()): ProviderHealth {
  let status = parseHealthStatus(getPath(payload, s.fields.healthStatus));
  const deps = getPath(payload, s.fields.healthDependencies);
  const services: NonNullable<ProviderHealth['services']> = [];
  if (deps && typeof deps === 'object' && !Array.isArray(deps)) {
    for (const [name, v] of Object.entries(deps as Rec)) {
      const st = parseHealthStatus(v && typeof v === 'object' ? (v as Rec).status : v);
      const err = v && typeof v === 'object' ? (v as Rec).error : undefined;
      services.push({ name: DEPENDENCY_LABEL[name] ?? name, status: st, message: typeof err === 'string' ? err : null });
    }
  }
  const down = services.filter((x) => x.status === 'down');
  if (httpStatus === 503) status = 'down';
  else if (status === 'unknown') status = down.length ? 'degraded' : 'ok';
  else if (status === 'ok' && down.length) status = 'degraded';
  const message =
    httpStatus === 503
      ? 'Serviço de integração indisponível (banco de dados da SPC Manager fora do ar)'
      : down.length
        ? `Com falha: ${down.map((x) => x.name + (x.message ? ` (${x.message})` : '')).join(', ')}`
        : null;
  return { status, checkedAt: now.toISOString(), message, ...(services.length ? { services } : {}) };
}

/**
 * Mensagem MQTT da SPC Manager (tópico spc/integration/custom/consumption), publicada a cada
 * leitura nova de um dispositivo: { data, hora (BRT), leituras: { <série do medidor>: {
 * cliente, numero_serie, unidade_consumidora, bateria, totalizador } } }.
 * A unidade consumidora é o mesmo código (CodInstalacao) usado pela API.
 */
export function mapMqttMessage(payload: unknown, tz: string, receivedAt = new Date()): { devices: NormalizedDevice[]; readings: NormalizedReading[] } {
  const devices: NormalizedDevice[] = [];
  const readings: NormalizedReading[] = [];
  if (!payload || typeof payload !== 'object') return { devices, readings };
  const p = payload as Rec;
  // Sem data/hora informadas pelo dispositivo, vale o momento em que a mensagem chegou.
  const time = str(p.data) ? (spcTime(p.data, str(p.hora) ?? '00:00', null, tz) ?? receivedAt) : receivedAt;
  const map = p.leituras;
  if (!map || typeof map !== 'object' || Array.isArray(map)) return { devices, readings };
  for (const [meterSerial, v] of Object.entries(map as Rec)) {
    if (!v || typeof v !== 'object') continue;
    const r = v as Rec;
    const unitId = str(r.unidade_consumidora)?.trim();
    if (!unitId) continue;
    devices.push({
      externalId: unitId,
      name: str(r.cliente)?.trim() ?? unitId,
      kind: DeviceKind.METER,
      metadata: { provider: 'spc-manager', meterSerial, deviceSerial: str(r.numero_serie)?.trim() ?? null },
    });
    const total = toNumber(r.totalizador);
    if (total !== null && total !== 0) {
      readings.push({ externalDeviceId: unitId, time, metric: Metrics.VOLUME, value: total, unit: null, raw: { ...r, meterSerial, source: 'mqtt' } });
    }
    const battery = toNumber(r.bateria);
    if (battery !== null) {
      readings.push({ externalDeviceId: unitId, time, metric: Metrics.BATTERY, value: battery, unit: '%', raw: { source: 'mqtt' } });
    }
  }
  return { devices, readings };
}

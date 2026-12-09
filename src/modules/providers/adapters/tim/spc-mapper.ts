import { DeviceKind } from '../../../../common/enums.js';
import { parseFlexibleDate, zonedToUtc } from '../../../../common/utils/dates.js';
import {
  NormalizedAlarm,
  NormalizedDevice,
  NormalizedReading,
  ProviderHealth,
  ProviderHealthStatus,
} from '../../provider-adapter.interface.js';
import { getPath } from '../payload-mapper.js';
import { FieldPath, SpcAlarmKind, SpcSettings } from './spc-settings.js';

type Rec = Record<string, unknown>;

const candidates = (f: FieldPath): string[] => (Array.isArray(f) ? f : [f]);

/** Primeiro valor presente entre os nomes candidatos. */
export function pick(rec: unknown, f: FieldPath): unknown {
  for (const path of candidates(f)) {
    if (!path) continue;
    const v = getPath(rec, path);
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

/** Extrai a lista de registros da resposta. */
export function extractList(payload: unknown, f: FieldPath): Rec[] {
  for (const path of candidates(f)) {
    const v = path ? getPath(payload, path) : payload;
    if (Array.isArray(v)) return v.filter((x): x is Rec => !!x && typeof x === 'object');
  }
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) return [payload as Rec];
  return [];
}

function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const s = v.trim();
    // "1.234,56" (pt-BR) ou "1234.56"
    const normalized = /,\d+$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s;
    const n = Number(normalized);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Remove acentos, espaços e caixa: "Consumo acima do limite" -> "consumo_acima_do_limite". */
export function normalizeKey(v: unknown): string {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function unitIdOf(rec: Rec, s: SpcSettings, parent?: Rec, excludeBareId = false): string | null {
  const fields = excludeBareId ? candidates(s.fields.unitId).filter((f) => f !== 'id') : s.fields.unitId;
  const id = pick(rec, fields) ?? (parent ? pick(parent, fields) : undefined);
  return id === undefined ? null : String(id);
}

/** Dispositivo (unidade consumidora) a partir de um registro qualquer da SPC Manager. */
export function deviceFromRecord(rec: Rec, s: SpcSettings): NormalizedDevice | null {
  const id = unitIdOf(rec, s);
  if (!id) return null;
  const plantId = pick(rec, s.fields.plantId);
  const plantName = pick(rec, s.fields.plantName);
  const lat = toNumber(pick(rec, s.fields.latitude));
  const lng = toNumber(pick(rec, s.fields.longitude));
  const address = pick(rec, s.fields.address);
  const name = pick(rec, s.fields.unitName);
  const site = plantName ?? plantId;
  return {
    externalId: id,
    name: name !== undefined && typeof name !== 'object' ? String(name) : id,
    kind: DeviceKind.METER,
    location:
      lat !== null || lng !== null || address || site
        ? {
            latitude: lat ?? undefined,
            longitude: lng ?? undefined,
            address: address ? String(address) : undefined,
            site: site !== undefined ? String(site) : undefined,
          }
        : undefined,
    metadata: {
      provider: 'spc-manager',
      ...(plantId !== undefined ? { plantId: String(plantId) } : {}),
      ...(plantName !== undefined ? { plantName: String(plantName) } : {}),
    },
  };
}

export function mapUnits(payload: unknown, s: SpcSettings): NormalizedDevice[] {
  return extractList(payload, s.fields.list)
    .map((r) => deviceFromRecord(r, s))
    .filter((d): d is NormalizedDevice => d !== null);
}

/** Instante da leitura: data/hora completa, ou hora (0-23) somada ao dia consultado. */
function readingTime(rec: Rec, s: SpcSettings, tz: string, day: string | null, parent?: Rec): Date | null {
  const hour = toNumber(pick(rec, s.fields.hour));
  const rawTime = pick(rec, s.fields.time) ?? (hour === null && parent ? pick(parent, s.fields.time) : undefined);
  if (hour !== null && hour >= 0 && hour <= 24) {
    const base = typeof rawTime === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawTime) ? rawTime : day;
    if (base) {
      const [y, m, d] = base.split('-').map(Number);
      return zonedToUtc(y, m, d, hour, 0, 0, tz);
    }
  }
  if (typeof rawTime === 'string' && /^\d{1,2}:\d{2}(:\d{2})?$/.test(rawTime) && day) {
    const [h, mi, se] = rawTime.split(':').map(Number);
    const [y, m, d] = day.split('-').map(Number);
    return zonedToUtc(y, m, d, h, mi, se ?? 0, tz);
  }
  return parseFlexibleDate(rawTime, tz);
}

function readingsFromRecord(rec: Rec, s: SpcSettings, tz: string, day: string | null, parent?: Rec): NormalizedReading[] {
  // Numa leitura aninhada, a unidade vem do registro pai ("id" do filho seria o da leitura).
  const unitId = parent ? (unitIdOf(parent, s) ?? unitIdOf(rec, s, undefined, true)) : unitIdOf(rec, s);
  const time = readingTime(rec, s, tz, day, parent);
  if (!unitId || !time) return [];
  const declaredUnit = pick(rec, s.fields.unit);
  const out: NormalizedReading[] = [];
  const seen = new Set<string>();
  for (const [field, metric] of Object.entries(s.metrics)) {
    if (seen.has(metric)) continue; // o primeiro campo encontrado define a métrica
    const value = toNumber(getPath(rec, field));
    if (value === null) continue;
    seen.add(metric);
    out.push({
      externalDeviceId: unitId,
      time,
      metric,
      value,
      unit: declaredUnit !== undefined ? String(declaredUnit) : (s.metricUnits[metric] ?? null),
      raw: rec,
    });
  }
  return out;
}

/**
 * Leituras (mais recente do dia ou horárias). Aceita registros "planos"
 * ({ unitId, timestamp, totalizer }) ou agrupados por unidade ({ unitId, readings: [...] }).
 */
export function mapReadings(payload: unknown, s: SpcSettings, tz: string, day: string | null): {
  devices: NormalizedDevice[];
  readings: NormalizedReading[];
} {
  const devices: NormalizedDevice[] = [];
  const readings: NormalizedReading[] = [];
  for (const rec of extractList(payload, s.fields.list)) {
    const dev = deviceFromRecord(rec, s);
    if (dev) devices.push(dev);
    const nested = pick(rec, s.fields.nestedReadings);
    if (Array.isArray(nested)) {
      for (const child of nested) {
        if (child && typeof child === 'object') readings.push(...readingsFromRecord(child as Rec, s, tz, day, rec));
      }
    } else {
      readings.push(...readingsFromRecord(rec, s, tz, day));
    }
  }
  return { devices, readings };
}

export function classifyAlarm(type: unknown, s: SpcSettings): SpcAlarmKind {
  const key = normalizeKey(type);
  if (!key) return 'other';
  for (const [name, kind] of Object.entries(s.alarmTypes)) {
    if (normalizeKey(name) === key) return kind;
  }
  if (/revers|ccw|contra_?fluxo|retorno/.test(key)) return 'reverse_flow';
  if (/limit|limite|excess|acima|exceed/.test(key)) return 'consumption_over_limit';
  return 'other';
}

const ALARM_LABEL: Record<SpcAlarmKind, string> = {
  consumption_over_limit: 'Consumo do dia acima do limite definido na SPC Manager',
  reverse_flow: 'Fluxo reverso detectado (pulsos no sentido contrário)',
  other: 'Alarme da SPC Manager',
};

export function mapAlarms(payload: unknown, s: SpcSettings, tz: string, day: string | null): NormalizedAlarm[] {
  const out: NormalizedAlarm[] = [];
  for (const rec of extractList(payload, s.fields.list)) {
    // Num alarme, "id" é o do alarme, não o da unidade.
    const unitId = unitIdOf(rec, s, undefined, true);
    if (!unitId) continue;
    const typeRaw = pick(rec, s.fields.alarmType);
    const kind = classifyAlarm(typeRaw, s);
    let time = parseFlexibleDate(pick(rec, s.fields.alarmTime), tz);
    if (!time && day) {
      const [y, m, d] = day.split('-').map(Number);
      time = zonedToUtc(y, m, d, 0, 0, 0, tz);
    }
    if (!time) continue;
    const value = toNumber(pick(rec, s.fields.alarmValue));
    const limit = toNumber(pick(rec, s.fields.alarmLimit));
    const providerMsg = pick(rec, s.fields.alarmMessage);
    let message = ALARM_LABEL[kind];
    if (kind === 'other' && typeRaw !== undefined) message += `: ${String(typeRaw)}`;
    if (kind === 'consumption_over_limit' && value !== null) {
      message += ` (consumo ${value}${limit !== null ? `, limite ${limit}` : ''})`;
    }
    if (providerMsg && typeof providerMsg === 'string' && providerMsg !== message) message += `. ${providerMsg}`;
    const alarmId = pick(rec, s.fields.alarmId);
    out.push({
      externalDeviceId: unitId,
      code: kind === 'other' ? `spc_${normalizeKey(typeRaw).slice(0, 40) || 'alarme'}` : kind,
      severity: s.alarmSeverity[kind] ?? s.alarmSeverity.other,
      message: message.slice(0, 1000),
      time,
      raw: { ...rec, ...(alarmId !== undefined ? { _alarmId: String(alarmId) } : {}) },
    });
  }
  return out;
}

export function parseHealthStatus(v: unknown): ProviderHealthStatus {
  if (v === true) return 'ok';
  if (v === false) return 'down';
  const k = normalizeKey(v);
  if (!k) return 'unknown';
  if (/^(ok|up|healthy|online|operational|operacional|pass|green|ativo|normal|available)$/.test(k)) return 'ok';
  if (/(degrad|warn|partial|instav|slow|lento|yellow|atencao)/.test(k)) return 'degraded';
  if (/(down|fail|error|erro|offline|unhealthy|critical|red|indisponivel|fora)/.test(k)) return 'down';
  return 'unknown';
}

const rank: Record<ProviderHealthStatus, number> = { ok: 0, unknown: 1, degraded: 2, down: 3 };

export function mapHealth(payload: unknown, s: SpcSettings, now = new Date()): ProviderHealth {
  const status0 = parseHealthStatus(pick(payload, s.fields.healthStatus));
  const rawServices = pick(payload, s.fields.healthServices);
  let services: ProviderHealth['services'];
  if (Array.isArray(rawServices)) {
    services = rawServices
      .filter((x): x is Rec => !!x && typeof x === 'object')
      .map((x) => ({
        name: String(pick(x, s.fields.serviceName) ?? 'serviço'),
        status: parseHealthStatus(pick(x, s.fields.serviceStatus)),
        message: (pick(x, s.fields.healthMessage) as string | undefined) ?? null,
      }));
  } else if (rawServices && typeof rawServices === 'object') {
    // Formato { api: { status: "UP" }, banco: "UP" }
    services = Object.entries(rawServices as Rec).map(([name, v]) => ({
      name,
      status: parseHealthStatus(v && typeof v === 'object' ? pick(v, s.fields.serviceStatus) : v),
      message: v && typeof v === 'object' ? ((pick(v, s.fields.healthMessage) as string | undefined) ?? null) : null,
    }));
  }
  // Sem status geral: vale o pior status entre os serviços (ou "ok" se a API respondeu sem detalhes).
  let status = status0;
  if (services?.length) {
    const worst = services.reduce<ProviderHealthStatus>((acc, x) => (rank[x.status] > rank[acc] ? x.status : acc), 'ok');
    if (status === 'unknown' || rank[worst] > rank[status]) status = status === 'unknown' && worst === 'unknown' ? 'unknown' : worst;
  } else if (status === 'unknown') {
    status = 'ok';
  }
  const message = pick(payload, s.fields.healthMessage);
  return {
    status,
    checkedAt: now.toISOString(),
    message: typeof message === 'string' ? message : null,
    ...(services?.length ? { services } : {}),
  };
}

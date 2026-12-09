import { DeviceKind } from '../../../common/enums.js';
import { NormalizedDevice, NormalizedReading } from '../provider-adapter.interface.js';

/**
 * Mapeamento configurável de campos. Cada provedor devolve JSON diferente;
 * em vez de reescrever código, ajustamos este mapa em `connection.settings.fieldMap`.
 * Caminhos aceitam notação de ponto: "data.items", "device.id".
 */
export interface FieldMap {
  /** Caminho da lista de registros na resposta ("" = a própria resposta é a lista). */
  list: string;
  deviceId: string;
  deviceName: string;
  deviceType: string;
  time: string;
  /** Formato longo: campo com o nome da métrica e campo com o valor. */
  metric: string;
  value: string;
  unit: string;
  latitude: string;
  longitude: string;
  address: string;
}

export interface MapperSettings {
  fieldMap: FieldMap;
  /** Nome no provedor -> métrica normalizada (ex.: { "consumo": "volume", "nivel": "level_percent" }). */
  metricAliases: Record<string, string>;
  /** Tipo de dispositivo no provedor -> DeviceKind (ex.: { "hidrometro": "meter" }). */
  deviceKindAliases: Record<string, DeviceKind>;
  /** Segundos se o timestamp vier em epoch segundos; ms se vier em milissegundos. */
  epochUnit?: 's' | 'ms';
}

export function getPath(obj: unknown, path: string): unknown {
  if (!path) return obj;
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc && typeof acc === 'object') return (acc as Record<string, unknown>)[key];
    return undefined;
  }, obj);
}

export function toList(payload: unknown, listPath: string): Record<string, unknown>[] {
  const value = getPath(payload, listPath);
  if (Array.isArray(value)) return value as Record<string, unknown>[];
  if (value && typeof value === 'object') return [value as Record<string, unknown>];
  return [];
}

export function parseTime(value: unknown, epochUnit: 's' | 'ms' = 'ms'): Date | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') return new Date(epochUnit === 's' ? value * 1000 : value);
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d;
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function mapDevices(payload: unknown, s: MapperSettings): NormalizedDevice[] {
  const f = s.fieldMap;
  return toList(payload, f.list)
    .map((rec): NormalizedDevice | null => {
      const id = getPath(rec, f.deviceId);
      if (id === undefined || id === null) return null;
      const type = String(getPath(rec, f.deviceType) ?? '').toLowerCase();
      const lat = toNumber(getPath(rec, f.latitude));
      const lng = toNumber(getPath(rec, f.longitude));
      const address = getPath(rec, f.address);
      return {
        externalId: String(id),
        name: (getPath(rec, f.deviceName) as string) ?? String(id),
        kind: s.deviceKindAliases[type] ?? DeviceKind.OTHER,
        location:
          lat !== null || lng !== null || address
            ? { latitude: lat ?? undefined, longitude: lng ?? undefined, address: address as string | undefined }
            : undefined,
        metadata: rec,
      };
    })
    .filter((d): d is NormalizedDevice => d !== null);
}

/**
 * Aceita dois formatos de registro:
 * - longo: { deviceId, timestamp, type: "consumo", value: 12.3 }
 * - largo: { deviceId, timestamp, consumo: 12.3, bateria: 98 }
 */
export function mapReadings(payload: unknown, s: MapperSettings): NormalizedReading[] {
  const f = s.fieldMap;
  const out: NormalizedReading[] = [];
  for (const rec of toList(payload, f.list)) {
    const deviceId = getPath(rec, f.deviceId);
    const time = parseTime(getPath(rec, f.time), s.epochUnit);
    if (deviceId === undefined || deviceId === null || !time) continue;
    const unit = (getPath(rec, f.unit) as string | undefined) ?? null;

    const metricName = f.metric ? getPath(rec, f.metric) : undefined;
    if (metricName !== undefined && metricName !== null) {
      const value = toNumber(getPath(rec, f.value));
      if (value === null) continue;
      const key = String(metricName);
      out.push({
        externalDeviceId: String(deviceId),
        time,
        metric: s.metricAliases[key] ?? s.metricAliases[key.toLowerCase()] ?? key.toLowerCase(),
        value,
        unit,
        raw: rec,
      });
      continue;
    }

    for (const [providerField, metric] of Object.entries(s.metricAliases)) {
      const value = toNumber(getPath(rec, providerField));
      if (value === null) continue;
      out.push({ externalDeviceId: String(deviceId), time, metric, value, unit: null, raw: rec });
    }
  }
  return out;
}

import { AlertSeverity, DeviceKind, Metrics } from '../../../../common/enums.js';
import { parseFlexibleDate } from '../../../../common/utils/dates.js';
import {
  BatchFileKind,
  BatchParseResult,
  NormalizedAlarm,
  NormalizedDevice,
} from '../../provider-adapter.interface.js';

/**
 * Leitura dos relatórios da integração BATCH da GroupLink (GL One Utilities).
 * Referência: https://docs.grouplinkone.com/br/documents/batch-integration-create
 *
 * Relatórios suportados (Água/Gás):
 * - Leituras dos Dispositivos: device_id, channel, city, remote_id, reading (m³), reading_date, battery...
 * - Alarmes (enviado junto com as leituras, arquivo alarm.<...>): alarm_code, alarm_date, alarm_criticality
 * - Inventário: Device Id, Nome do dispositivo, Remote Id, Nome do Grupo, Endereço, Latitude, Longitude...
 * - Última Leitura dos Dispositivos: device_id, read_at, last_reading, unit, display_address...
 * O tipo do arquivo é identificado pelas colunas, então o nome do arquivo não importa.
 */

export interface GroupLinkBatchOptions {
  timezone?: string;
  vertical?: 'water_gas' | 'energy';
}

/** Descrição em português dos códigos de alarme da GroupLink. */
export const GROUPLINK_ALARMS: Record<string, string> = {
  MAX_FLOW: 'Vazão máxima',
  REVERSE_FLOW: 'Fluxo reverso',
  MAGNETIC_FRAUDULENCE: 'Fraude magnética',
  LEAKAGE: 'Vazamento',
  WIRE_CUTTING: 'Corte de fio',
  CALIBRATING: 'Calibrando',
  VIOLATION: 'Violação',
};

const SEVERITY: Record<string, AlertSeverity> = {
  LOW: AlertSeverity.INFO,
  MEDIUM: AlertSeverity.WARNING,
  HIGH: AlertSeverity.CRITICAL,
};

/** "Nome do Grupo" -> "nome_do_grupo"; "Device Id" -> "device_id". */
export function normalizeKey(key: string): string {
  return key
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

type Row = Record<string, unknown>;

/** Colunas marcadas "(GMT-03)" nos relatórios em português. */
const BRT = 'America/Sao_Paulo';

export function normalizeUnit(unit: string | undefined): string | undefined {
  if (!unit) return undefined;
  return unit.replace('³', '3').replace('²', '2').trim();
}

function normalizeRow(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) out[normalizeKey(k)] = typeof v === 'bigint' ? Number(v) : v;
  return out;
}

function pick(row: Row, ...keys: string[]): unknown {
  for (const k of keys) {
    const v = row[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

export function num(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  let s = String(value).trim();
  // "1.234,56" -> 1234.56 ; "152,100" -> 152.1 ; "152.100" -> 152.1
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function str(value: unknown): string | undefined {
  return value === undefined || value === null || value === '' ? undefined : String(value);
}

/** Canal 1 (ou ausente) é o próprio dispositivo; canais extras viram "<device_id>:<canal>". */
export function externalIdOf(deviceId: unknown, channel?: unknown): string {
  const id = String(deviceId);
  const ch = str(channel);
  return !ch || ch === '0' || ch === '1' ? id : `${id}:${ch}`;
}

export function classify(fileName: string, columns: string[]): BatchFileKind {
  const base = fileName.split('/').pop()!.toLowerCase();
  const has = (c: string) => columns.includes(c);
  if (base.startsWith('teste de credenciais')) return 'ignored';
  if (base.startsWith('alarm.') || has('alarm_code') || has('tipo_alarme')) return 'alarms';
  if (has('last_reading')) return 'latest';
  if (has('reading') && (has('reading_date') || has('reading_time'))) return 'readings';
  if (has('device_id') && (has('nome_do_grupo') || has('fator_de_pulso') || has('modelo') || has('nome_do_dispositivo'))) {
    return 'inventory';
  }
  return 'ignored';
}

export function parseGroupLinkBatch(fileName: string, rawRows: Row[], opts: GroupLinkBatchOptions = {}): BatchParseResult {
  const rows = rawRows.map(normalizeRow);
  const columns = rows.length ? Object.keys(rows[0]) : [];
  const kind = classify(fileName, columns);
  const result: BatchParseResult = { kind, devices: [], readings: [], alarms: [] };
  const tz = opts.timezone;
  const totalMetric = opts.vertical === 'energy' ? Metrics.ENERGY : Metrics.VOLUME;
  const totalUnit = opts.vertical === 'energy' ? 'kWh' : 'm3';
  const kindOfDevice = DeviceKind.METER;
  const devices = new Map<string, NormalizedDevice>();
  let noTime = 0;
  let noValue = 0;
  let sampleTime: unknown;
  const addDevice = (d: NormalizedDevice) => devices.set(d.externalId, { ...devices.get(d.externalId), ...d });

  for (const r of rows) {
    const deviceId = pick(r, 'device_id');
    if (deviceId === undefined) continue;
    const externalId = externalIdOf(deviceId, r.channel);

    if (kind === 'readings') {
      const rawTime = pick(r, 'reading_date', 'reading_time');
      const time = parseFlexibleDate(rawTime, tz);
      if (!time) {
        noTime++;
        sampleTime ??= rawTime;
        continue;
      }
      const value = num(r.reading);
      if (value === null) noValue++;
      if (value !== null) {
        result.readings.push({ externalDeviceId: externalId, time, metric: totalMetric, value, unit: totalUnit, raw: r });
      }
      const battery = num(r.battery);
      if (battery !== null) {
        result.readings.push({ externalDeviceId: externalId, time, metric: Metrics.BATTERY, value: battery, unit: null });
      }
      addDevice({
        externalId,
        name: str(r.device_name),
        kind: kindOfDevice,
        metadata: { city: r.city, remoteId: r.remote_id, multiplier: num(r.multiplier), channel: r.channel },
      });
    } else if (kind === 'latest') {
      // read_at vem como "19/12/2026, 11:51:02 GMT-3"; last_seen_epoch (ms) é a reserva.
      const time = parseFlexibleDate(pick(r, 'read_at'), tz) ?? parseFlexibleDate(pick(r, 'last_seen_epoch'), tz);
      const value = num(r.last_reading);
      if (!time) {
        noTime++;
        sampleTime ??= pick(r, 'read_at');
      }
      if (time && value !== null) {
        result.readings.push({
          externalDeviceId: externalId,
          time,
          metric: totalMetric,
          value,
          unit: normalizeUnit(str(r.unit)) ?? totalUnit,
          raw: r,
        });
      }
      const lat = num(r.latitude);
      const lng = num(r.longitude);
      addDevice({
        externalId,
        name: str(pick(r, 'name')),
        kind: kindOfDevice,
        location: { latitude: lat ?? undefined, longitude: lng ?? undefined, address: str(r.display_address) },
        metadata: { serialNumber: r.serial_number, remoteId: r.remote_id, activeAlerts: r.alerts, pulseFactor: num(r.device_pulse_factor) },
      });
    } else if (kind === 'inventory') {
      const lat = num(r.latitude);
      const lng = num(r.longitude);
      addDevice({
        externalId,
        name: str(r.nome_do_dispositivo),
        kind: kindOfDevice,
        location: {
          latitude: lat ?? undefined,
          longitude: lng ?? undefined,
          address: str(r.endereco),
          site: str(r.nome_do_grupo),
        },
        metadata: {
          remoteId: r.remote_id,
          group: r.nome_do_grupo,
          providerStatus: r.status,
          model: r.modelo,
          pulseFactor: num(r.fator_de_pulso),
          deviceOffset: num(r.offset_do_dispositivo),
          activatedAt: parseFlexibleDate(r.data_de_ativacao, tz)?.toISOString(),
          activatedBy: r.quem_ativou,
        },
      });
    } else if (kind === 'alarms') {
      // Relatório novo em português: tipo_alarme, "aberta_em (GMT-03)", status_atual.
      const code = String(pick(r, 'alarm_code', 'tipo_alarme') ?? '').toUpperCase().trim().replace(/\s+/g, '_');
      const time = r.alarm_date !== undefined ? parseFlexibleDate(r.alarm_date, tz) : parseFlexibleDate(pick(r, 'aberta_em_gmt_03', 'aberta_em'), BRT);
      if (str(r.status_atual) && /resolv|fechad|encerr/i.test(String(r.status_atual))) continue;
      if (!code || !time) continue;
      const label = GROUPLINK_ALARMS[code] ?? code;
      const alarm: NormalizedAlarm = {
        externalDeviceId: externalId,
        code,
        severity: SEVERITY[String(r.alarm_criticality ?? '').toUpperCase()] ?? AlertSeverity.WARNING,
        message: `GroupLink: ${label} (${code})`,
        time,
        raw: r,
      };
      result.alarms.push(alarm);
      addDevice({ externalId, name: str(r.device_name), kind: kindOfDevice, metadata: { city: r.city, remoteId: r.remote_id, unit: r.unity, group: r.grupo } });
    }
  }
  const warnings: string[] = [];
  if (kind === 'ignored' && rows.length) warnings.push(`Colunas não reconhecidas: ${columns.slice(0, 20).join(', ')}`);
  if (noTime) warnings.push(`${noTime} linha(s) sem data válida (ex.: "${String(sampleTime ?? '')}")`);
  if (noValue) warnings.push(`${noValue} linha(s) sem valor em "reading"`);
  if (rows.length && !columns.includes('device_id')) warnings.push(`Sem coluna device_id (colunas: ${columns.slice(0, 20).join(', ')})`);
  if (warnings.length) result.warnings = warnings;
  // Remove campos vazios para não apagar dados já conhecidos do dispositivo.
  result.devices = [...devices.values()].map((d) => ({
    ...d,
    metadata: Object.fromEntries(Object.entries(d.metadata ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== '')),
  }));
  return result;
}

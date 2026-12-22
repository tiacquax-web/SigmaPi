import type { Severity } from './types';

/** Conector configurável: tipos da API e funções da tela (sem React, para testar). */
export type ConnectorSource = 'api' | 'webhook' | 'mqtt' | 'file' | 'sheet';

export interface ValueRule {
  path: string;
  metric: string;
  factor?: number | string;
  unit?: string;
}

export interface AlarmRule {
  path: string;
  equals?: string;
  message: string;
  severity: Severity;
}

export interface ConnectorMap {
  list: string;
  deviceId: string;
  deviceName?: string;
  time?: string;
  timeOfDay?: string;
  values: ValueRule[];
  metricField?: string;
  valueField?: string;
  alarms?: AlarmRule[];
  latitude?: string;
  longitude?: string;
  address?: string;
  decimal?: 'auto' | 'comma' | 'point';
  timeFormat?: 'auto' | 'mdy';
  deviceKind?: 'meter' | 'reservoir';
}

export interface FieldInfo {
  path: string;
  example: string;
}

export interface ConnectorTemplate {
  code: string;
  name: string;
  description: string;
  sources: ConnectorSource[];
  documented?: string;
  config: { map?: ConnectorMap; webhook?: { auth: 'header' | 'url' | 'hmac'; header?: string } };
  mqttTopics?: string[];
  sample?: unknown;
}

export interface PreviewResult {
  records: number;
  readings: number;
  devices: number;
  alarms: { externalDeviceId: string; message: string }[];
  warnings: string[];
  items: { externalDeviceId: string; name: string | null; time: string; metric: string; value: number; unit: string | null }[];
}

export interface PreviewResponse {
  map: ConnectorMap;
  fields: FieldInfo[];
  lists: string[];
  result: PreviewResult | null;
}

export const GENERIC_CODE = 'generico';
export const EMPTY_MAP: ConnectorMap = { list: '', deviceId: '', values: [{ path: '', metric: 'volume' }] };

export const SOURCE_LABEL: Record<ConnectorSource, string> = {
  api: 'API do fornecedor',
  webhook: 'Webhook',
  mqtt: 'MQTT',
  file: 'Arquivos em nuvem',
  sheet: 'Planilha',
};

/** O que cada valor pode ser. O multiplicador leva para a unidade usada no sistema. */
export const VALUE_KINDS: { key: string; label: string; metric: string; factor?: number; unit?: string }[] = [
  { key: 'volume_m3', label: 'Leitura acumulada (m³)', metric: 'volume', unit: 'm3' },
  { key: 'volume_l', label: 'Leitura acumulada (litros)', metric: 'volume', factor: 0.001, unit: 'm3' },
  { key: 'energy_kwh', label: 'Energia acumulada (kWh)', metric: 'energy', unit: 'kWh' },
  { key: 'energy_wh', label: 'Energia acumulada (Wh)', metric: 'energy', factor: 0.001, unit: 'kWh' },
  { key: 'flow_m3h', label: 'Vazão (m³/h)', metric: 'flow', unit: 'm3/h' },
  { key: 'flow_lh', label: 'Vazão (litros/h)', metric: 'flow', factor: 0.001, unit: 'm3/h' },
  { key: 'power_kw', label: 'Potência (kW)', metric: 'power', unit: 'kW' },
  { key: 'level_pct', label: 'Nível (%)', metric: 'level_percent', unit: '%' },
  { key: 'level_cm', label: 'Nível (cm)', metric: 'level_cm', unit: 'cm' },
  { key: 'level_m', label: 'Nível (metros ou mca)', metric: 'level_cm', factor: 100, unit: 'cm' },
  { key: 'pressure', label: 'Pressão (bar)', metric: 'pressure', unit: 'bar' },
  { key: 'temperature', label: 'Temperatura (°C)', metric: 'temperature', unit: '°C' },
  { key: 'battery', label: 'Bateria (%)', metric: 'battery', unit: '%' },
  { key: 'signal', label: 'Sinal (dBm)', metric: 'signal', unit: 'dBm' },
];

const factorOf = (r: ValueRule) => (r.factor === undefined || r.factor === '' ? 1 : Number(String(r.factor).replace(',', '.')));

/** Tipo escolhido na lista; multiplicador diferente dos prontos (ex.: pulsos) aparece como "personalizado". */
export function valueKind(r: ValueRule): string {
  const exact = VALUE_KINDS.find((k) => k.metric === r.metric && (k.factor ?? 1) === factorOf(r));
  return exact?.key ?? `custom:${r.metric}`;
}

export function sourceOf(settings: Record<string, any>): ConnectorSource {
  if (settings.generic?.http) return 'api';
  if (settings.mqtt) return 'mqtt';
  if (settings.batch) return 'file';
  if (settings.generic?.webhook) return 'webhook';
  return settings.generic ? 'sheet' : 'api';
}

/** Só o que está preenchido vai para a API. */
export function cleanMap(m: ConnectorMap): ConnectorMap | undefined {
  const values = m.values
    .filter((v) => v.path.trim())
    .map((v) => ({ path: v.path.trim(), metric: v.metric, unit: v.unit, ...(factorOf(v) !== 1 ? { factor: factorOf(v) } : {}) }));
  if (!m.deviceId.trim() && !values.length) return undefined;
  return { ...m, values, alarms: m.alarms?.filter((a) => a.path.trim()) };
}

/** Linha do cabeçalho: a primeira com quase todas as colunas preenchidas (acima dela ficam título e endereço). */
export function headerRowIndex(rows: string[][]): number {
  const filled = rows.slice(0, 40).map((r) => r.filter((c) => c.trim()).length);
  const max = Math.max(0, ...filled);
  const i = filled.findIndex((n) => n >= 2 && n >= max * 0.6);
  return i < 0 ? 0 : i;
}

/** Linhas da planilha viram objetos com o nome da coluna. */
export function sheetToObjects(rows: string[][], header = headerRowIndex(rows)): Record<string, string>[] {
  const head = rows[header] ?? [];
  const width = Math.max(0, ...rows.slice(header).map((r) => r.length));
  const names: string[] = [];
  for (let i = 0; i < width; i++) {
    const base = (head[i] ?? '').replace(/\s+/g, ' ').trim() || `Coluna ${i + 1}`;
    let name = base;
    for (let n = 2; names.includes(name); n++) name = `${base} (${n})`;
    names.push(name);
  }
  return rows
    .slice(header + 1)
    .filter((r) => r.some((c) => c.trim()))
    .map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] ?? ''])));
}

export function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' })[c]!);
}

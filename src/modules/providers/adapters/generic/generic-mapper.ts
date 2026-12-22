import { DeviceKind } from '../../../../common/enums.js';
import { parseFlexibleDate, zonedToUtc } from '../../../../common/utils/dates.js';
import { APP_TIMEZONE } from '../../../../common/utils/timezone.js';
import { NormalizedAlarm, NormalizedDevice, NormalizedReading } from '../../provider-adapter.interface.js';
import type { GenericMap } from './generic-settings.js';

/** Um registro a ler, com o caminho até ele (para buscar campos do nível de cima). */
export interface Rec {
  value: unknown;
  key?: string;
  parent?: Rec;
}

export interface MapContext {
  timezone?: string;
  topic?: string;
  /** Hora de chegada, usada quando o mapeamento não tem campo de data. */
  receivedAt?: Date;
  /** Medidor da consulta (APIs que consultam um por vez e não repetem o ID na resposta). */
  deviceId?: string;
}

export interface MapResult {
  devices: NormalizedDevice[];
  readings: NormalizedReading[];
  alarms: NormalizedAlarm[];
  warnings: string[];
  records: number;
}

const MAX_RECORDS = 100_000;
const DAY_MS = 86_400_000;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Aceita a chave inteira antes de separar por ponto: cabeçalhos de planilha têm ponto ("Leit. Atual"). */
function dig(value: unknown, path: string): unknown {
  if (!path) return value;
  if (value === null || typeof value !== 'object') return undefined;
  if (Object.hasOwn(value, path)) return (value as Record<string, unknown>)[path];
  let dot = path.indexOf('.');
  while (dot > 0) {
    const head = path.slice(0, dot);
    if (Object.hasOwn(value, head)) {
      const found = dig((value as Record<string, unknown>)[head], path.slice(dot + 1));
      if (found !== undefined) return found;
    }
    dot = path.indexOf('.', dot + 1);
  }
  return undefined;
}

/** Percorre a resposta até os registros. `*` abre uma lista ou os itens de um objeto. */
export function expandRecords(payload: unknown, listPath: string): Rec[] {
  let level: Rec[] = [{ value: payload }];
  const parts = listPath.split('*').map((p) => p.replace(/^\.|\.$/g, ''));
  parts.forEach((part, i) => {
    const next: Rec[] = [];
    for (const rec of level) {
      const value = dig(rec.value, part);
      if (value === undefined || value === null) continue;
      const base: Rec = part ? { value, key: part.split('.').pop(), parent: rec } : rec;
      const isLast = i === parts.length - 1;
      // No fim do caminho, uma lista é aberta sozinha: "data" vale o mesmo que "data.*".
      if (isLast && !Array.isArray(value)) {
        next.push(base);
        continue;
      }
      if (typeof value !== 'object') continue;
      for (const [key, item] of Object.entries(value)) {
        next.push({ value: item, key, parent: base });
        if (next.length > MAX_RECORDS) throw new Error(`Resposta grande demais (mais de ${MAX_RECORDS} registros)`);
      }
    }
    level = next;
  });
  return level;
}

/** Nível de cima com conteúdo próprio: a lista que contém o registro não conta como nível. */
function parentOf(rec: Rec): Rec | undefined {
  let p = rec.parent;
  while (p && Array.isArray(p.value)) p = p.parent;
  return p;
}

export function readField(rec: Rec | undefined, path: string | undefined, ctx: MapContext = {}): unknown {
  if (!rec || !path) return undefined;
  if (path.startsWith('=')) return path.slice(1);
  if (path.startsWith('$pai.')) return readField(parentOf(rec), path.slice(5), ctx);
  if (path === '$chave') return rec.key;
  if (path === '$dispositivo') return ctx.deviceId;
  const topic = path.match(/^\$topico\.(\d+)$/);
  if (topic) return ctx.topic?.split('/')[Number(topic[1])];
  if (path === '$valor') return rec.value;
  return dig(rec.value, path);
}

/** Número em qualquer formato: 1234.5, "1.234,5", "1,234.5", "123,4 m³". */
export function parseNumber(v: unknown, decimal: GenericMap['decimal'] = 'auto'): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v !== 'string') return null;
  const m = v.trim().match(/^([-+]?[\d.,\s]*\d(?:[eE][-+]?\d+)?)\s*[a-zA-Z%°/³²]{0,8}$/);
  if (!m) return null;
  let s = m[1].replace(/\s/g, '');
  if (decimal === 'comma') s = s.replace(/\./g, '').replace(',', '.');
  else if (decimal === 'point') s = s.replace(/,/g, '');
  else {
    const comma = s.lastIndexOf(',');
    const dot = s.lastIndexOf('.');
    if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (comma >= 0) s = s.indexOf(',') === comma ? s.replace(',', '.') : s.replace(/,/g, '');
    else if (dot >= 0 && s.indexOf('.') !== dot) s = s.replace(/\./g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function localTime(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): Date | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  if (new Date(Date.UTC(y, mo - 1, d)).getUTCDate() !== d) return null;
  return zonedToUtc(y, mo, d, h, mi, s, tz);
}

/** Data em qualquer formato comum, inclusive o número de série do Excel e datas compactas (20261222145800). */
export function parseWhen(date: unknown, timeOfDay: unknown, map: Pick<GenericMap, 'timeFormat'>, tz: string = APP_TIMEZONE): Date | null {
  if (date === undefined || date === null || date === '') return null;
  let when = date;
  if (timeOfDay !== undefined && timeOfDay !== null && timeOfDay !== '') {
    const frac = typeof timeOfDay === 'number' || /^0?[.,]\d+$/.test(String(timeOfDay)) ? Number(String(timeOfDay).replace(',', '.')) : NaN;
    const day = String(date).trim();
    if (Number.isFinite(frac) && frac >= 0 && frac < 1 && /^\d+(\.0+)?$/.test(day)) when = Number(day) + frac;
    else if (Number.isFinite(frac) && frac >= 0 && frac < 1) {
      const secs = Math.round(frac * 86400);
      const p2 = (n: number) => String(n).padStart(2, '0');
      when = `${day.split(/[T ]/)[0]} ${p2(Math.floor(secs / 3600))}:${p2(Math.floor(secs / 60) % 60)}:${p2(secs % 60)}`;
    } else when = `${day.split(/[T ]/)[0]} ${String(timeOfDay).trim()}`;
  }
  if (when instanceof Date) return parseFlexibleDate(when, tz);
  const s = String(when).trim().replace(',', /^\d+,\d+$/.test(String(when).trim()) ? '.' : ',');

  if (/^\d+(\.\d+)?$/.test(s)) {
    const compactDate = s.match(/^((?:19|20)\d{2})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})?)?$/);
    if (compactDate && [8, 12, 14].includes(s.length)) {
      const [, y, mo, d, h, mi, sec] = compactDate;
      const t = localTime(+y, +mo, +d, +(h ?? 0), +(mi ?? 0), +(sec ?? 0), tz);
      if (t) return t;
    }
    const n = Number(s);
    if (n >= 20_000 && n < 80_000) {
      const wall = new Date(Math.round((n - 25_569) * 86_400) * 1000);
      return zonedToUtc(wall.getUTCFullYear(), wall.getUTCMonth() + 1, wall.getUTCDate(), wall.getUTCHours(), wall.getUTCMinutes(), wall.getUTCSeconds(), tz);
    }
    return parseFlexibleDate(n, tz);
  }

  const slash = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:[T\s,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*(am|pm)?)?$/i);
  if (slash) {
    const [, a, b, yy, h, mi, sec, ampm] = slash;
    const [d, mo] = map.timeFormat === 'mdy' ? [+b, +a] : [+a, +b];
    let hour = +(h ?? 0);
    if (ampm) hour = (hour % 12) + (ampm.toLowerCase() === 'pm' ? 12 : 0);
    return localTime(yy.length === 2 ? 2000 + +yy : +yy, mo, d, hour, +(mi ?? 0), +(sec ?? 0), tz);
  }
  const ymd = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?)?$/);
  if (ymd) return localTime(+ymd[1], +ymd[2], +ymd[3], +(ymd[4] ?? 0), +(ymd[5] ?? 0), +(ymd[6] ?? 0), tz);
  // ISO com fuso e mais de 3 casas nos segundos (LoRaWAN manda nanossegundos).
  return parseFlexibleDate(s.replace(/(\.\d{3})\d+(?=Z|[+-]\d{2}:?\d{2}$)/i, '$1'), tz);
}

function isOn(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v !== 'string') return false;
  return !/^(|0|0[.,]0+|false|falso|n[aã]o|no|n|off|ok|normal|null|-)$/i.test(v.trim());
}

function alarmState(v: unknown, equals: string | undefined): boolean {
  if (equals === undefined) return isOn(v);
  const same = (x: unknown) => String(x).trim().toLowerCase() === equals.toLowerCase();
  return Array.isArray(v) ? v.some(same) : same(v);
}

function rawOf(rec: Rec): Record<string, unknown> | undefined {
  if (!isObj(rec.value)) return undefined;
  return JSON.stringify(rec.value).length <= 4000 ? rec.value : undefined;
}

const text = (v: unknown): string | undefined => {
  if (v === undefined || v === null || typeof v === 'object') return undefined;
  return String(v).trim() || undefined;
};

/** Converte uma resposta de API, webhook, mensagem MQTT ou linhas de planilha com o mapeamento do painel. */
export function mapGeneric(payload: unknown, map: GenericMap, ctx: MapContext = {}): MapResult {
  const tz = ctx.timezone || APP_TIMEZONE;
  const receivedAt = ctx.receivedAt ?? new Date();
  const records = expandRecords(payload, map.list);
  const devices = new Map<string, NormalizedDevice>();
  const readings = new Map<string, NormalizedReading>();
  const alarms = new Map<string, NormalizedAlarm>();
  const problems = new Map<string, { count: number; example?: string }>();
  const problem = (msg: string, example?: unknown) => {
    const p = problems.get(msg) ?? { count: 0, example: example === undefined ? undefined : String(example).slice(0, 60) };
    p.count++;
    problems.set(msg, p);
  };
  const byName = new Map(map.values.map((v) => [v.path.trim().toLowerCase(), v]));

  for (const rec of records) {
    const id = text(readField(rec, map.deviceId, ctx)) ?? ctx.deviceId;
    if (!id) {
      problem('sem identificação do medidor');
      continue;
    }
    if (id.length > 200) {
      problem('identificação do medidor longa demais', id);
      continue;
    }
    let time = receivedAt;
    if (map.time) {
      const rawTime = readField(rec, map.time, ctx);
      const parsed = parseWhen(rawTime, readField(rec, map.timeOfDay, ctx), map, tz);
      if (!parsed || Number.isNaN(parsed.getTime())) {
        problem('com data vazia ou não reconhecida', rawTime);
        continue;
      }
      // Relógio errado: uma data no futuro faria a coleta pular as leituras seguintes.
      if (parsed.getTime() > receivedAt.getTime() + DAY_MS || parsed.getUTCFullYear() < 2000) {
        problem('com data impossível', rawTime);
        continue;
      }
      time = parsed;
    }

    const raw = rawOf(rec);
    const found: { metric: string; value: number; unit?: string }[] = [];
    if (map.metricField && map.valueField) {
      const name = text(readField(rec, map.metricField, ctx));
      const rule = name ? byName.get(name.toLowerCase()) : undefined;
      if (!rule) problem('com tipo de medição sem correspondência', name ?? 'vazio');
      else {
        const rawValue = readField(rec, map.valueField, ctx);
        const value = parseNumber(rawValue, map.decimal);
        if (value === null) problem('com valor vazio ou inválido', rawValue ?? 'vazio');
        else found.push({ metric: rule.metric, value: value * (rule.factor ?? 1), unit: rule.unit });
      }
    } else {
      for (const rule of map.values) {
        const rawValue = readField(rec, rule.path, ctx);
        if (rawValue === undefined || rawValue === null || rawValue === '') continue;
        const value = parseNumber(rawValue, map.decimal);
        if (value === null) problem(`com valor inválido em "${rule.path}"`, rawValue);
        else found.push({ metric: rule.metric, value: value * (rule.factor ?? 1), unit: rule.unit });
      }
      if (!found.length && !map.alarms?.length) problem('sem nenhum dos valores mapeados');
    }

    for (const f of found) {
      const value = Number(f.value.toPrecision(15));
      readings.set(`${id}\u0000${f.metric}\u0000${time.getTime()}`, { externalDeviceId: id, time, metric: f.metric, value, unit: f.unit ?? null, raw });
    }
    for (const a of map.alarms ?? []) {
      const v = readField(rec, a.path, ctx);
      if (v !== undefined && alarmState(v, a.equals)) {
        const key = `${id}\u0000${a.code}`;
        const prev = alarms.get(key);
        if (!prev || prev.time < time) alarms.set(key, { externalDeviceId: id, code: a.code, severity: a.severity, message: a.message, time, raw });
      }
    }

    const lat = parseNumber(readField(rec, map.latitude, ctx), 'auto');
    const lng = parseNumber(readField(rec, map.longitude, ctx), 'auto');
    const address = text(readField(rec, map.address, ctx));
    const isLevel = found.some((f) => f.metric.startsWith('level_'));
    const prev = devices.get(id);
    devices.set(id, {
      externalId: id,
      name: text(readField(rec, map.deviceName, ctx))?.slice(0, 200) ?? prev?.name,
      kind: map.deviceKind ?? (isLevel || prev?.kind === DeviceKind.RESERVOIR ? DeviceKind.RESERVOIR : DeviceKind.METER),
      location: lat !== null || lng !== null || address ? { latitude: lat ?? undefined, longitude: lng ?? undefined, address } : prev?.location,
    });
  }

  const warnings: string[] = [];
  if (!records.length) warnings.push(map.list ? `Nada encontrado em "${map.list}"` : 'Nenhum registro na resposta');
  for (const [msg, p] of problems) {
    warnings.push(`${p.count} registro${p.count > 1 ? 's' : ''} ${msg}${p.example !== undefined ? ` (ex.: ${p.example})` : ''}`);
  }
  return { devices: [...devices.values()], readings: [...readings.values()], alarms: [...alarms.values()], warnings, records: records.length };
}

// ------------------------------------------------------------- sugestão de mapeamento

export interface FieldInfo {
  path: string;
  example: string;
}

/** Campos simples de um registro (até 5 níveis), mais os do nível de cima. */
export function listFields(recs: Rec[]): FieldInfo[] {
  const out = new Map<string, string>();
  const walk = (value: unknown, prefix: string, depth: number) => {
    if (out.size >= 300) return;
    if (value === null || typeof value !== 'object') {
      if (prefix && (!out.has(prefix) || !out.get(prefix))) out.set(prefix, value === null || value === undefined ? '' : String(value).slice(0, 80));
      return;
    }
    if (depth <= 0) return;
    const entries = Array.isArray(value) ? value.slice(0, 2).map((v, i) => [String(i), v] as const) : Object.entries(value);
    for (const [k, v] of entries) walk(v, prefix ? `${prefix}.${k}` : k, depth - 1);
  };
  for (const rec of recs.slice(0, 5)) {
    if (rec.value !== null && typeof rec.value !== 'object') out.set('$valor', String(rec.value).slice(0, 80));
    walk(rec.value, '', 5);
    let up = parentOf(rec);
    let prefix = '$pai.';
    for (let i = 0; up && i < 3; i++) {
      if (isObj(up.value)) for (const [k, v] of Object.entries(up.value)) if ((v === null || typeof v !== 'object') && !out.get(prefix + k)) out.set(prefix + k, String(v ?? '').slice(0, 80));
      up = parentOf(up);
      prefix += '$pai.';
    }
    if (rec.key !== undefined && !/^\d+$/.test(rec.key)) out.set('$chave', rec.key);
  }
  return [...out].map(([path, example]) => ({ path, example }));
}

const plain = (s: string) =>
  s
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

const DEVICE_NAMES = [
  /^(dev_?eui|device_?id|id_?(do_)?(dispositivo|medidor)|(numero|num|n)_?(de_|do_)?(serie|medidor|hidrometro)|serial(_?number|_?no)?|meter_?(id|serial|number)|chassi|hidrometro|medidor|registro)$/,
  /(dev_?eui|device_?id|serial|serie|chassi|hidrometro|medidor|meter_?id)/,
  /^(imei|codigo|cod|id)$/,
];
const TIME_NAMES = [
  /^(timestamp|date_?time|data_?(e_)?hora|reading_?(date|time)|read_?at|data_?(da_)?leitura|dt_?leitura|received_?at|time)$/,
  /(timestamp|datetime|data_hora|leitura_em|read_at|reading_date|data_(da_)?leitura|dt_leit|received_at)/,
  /^(data|date|hora|time|ts|created_?at)$/,
];
/** Nome do campo → métrica. A ordem importa: a primeira que casar vale. */
const VALUE_NAMES: [RegExp, string, number?][] = [
  [/bater|battery|batt/, 'battery'],
  [/^(rssi|sinal|signal)$|_rssi$/, 'signal'],
  [/temperat|^temp$/, 'temperature'],
  [/press(ao|ure)/, 'pressure'],
  [/vazao|flow_?rate|^flow$/, 'flow'],
  [/(nivel|level).*(cm)/, 'level_cm'],
  [/nivel|^level$|level_percent/, 'level_percent'],
  [/kwh|energia|energy/, 'energy'],
  [/potencia|^power$/, 'power'],
  [/litros|liters|litres/, 'volume', 0.001],
  [/leit(ura)?_?(atual)|volume|totali[sz]a|indice|current_?reading|last_?reading|^leitura$|^reading$|meter_?reading|acumulad/, 'volume'],
];

function pick(fields: FieldInfo[], names: RegExp[], ok: (f: FieldInfo) => boolean): string | undefined {
  for (const re of names) {
    const hit = fields.find((f) => re.test(plain(f.path.split('.').pop() ?? f.path)) && f.example !== '' && ok(f));
    if (hit) return hit.path;
  }
  return undefined;
}

/** Listas de registros dentro da amostra, da mais provável à menos provável. */
function candidateLists(payload: unknown): string[] {
  const out: { path: string; size: number }[] = [];
  const walk = (value: unknown, path: string, depth: number) => {
    if (depth > 5 || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      const first = value.find((v) => v !== null && v !== undefined);
      if (isObj(first)) {
        out.push({ path, size: value.length });
        walk(first, path ? `${path}.*` : '*', depth + 1);
      }
      return;
    }
    const entries = Object.entries(value);
    // Objeto usado como lista: { "A21L55": {...}, "A21L56": {...} }
    if (entries.length > 1 && entries.every(([, v]) => isObj(v)) && new Set(entries.map(([, v]) => Object.keys(v as object).sort().join())).size === 1) {
      out.push({ path: path ? `${path}.*` : '*', size: entries.length });
    }
    for (const [k, v] of entries) walk(v, path ? `${path}.${k}` : k, depth + 1);
  };
  walk(payload, '', 0);
  if (!Array.isArray(payload)) out.push({ path: '', size: 1 });
  return [...new Set(out.map((o) => o.path))];
}

export interface Suggestion {
  map: GenericMap;
  fields: FieldInfo[];
  lists: string[];
}

/** Propõe o mapeamento a partir de uma amostra; a pessoa confere e corrige na tela. */
export function suggestMapping(payload: unknown): Suggestion {
  const lists = candidateLists(payload);
  let best: { score: number; map: GenericMap; fields: FieldInfo[] } | null = null;
  for (const list of lists) {
    const recs = expandRecords(payload, list);
    const fields = listFields(recs);
    const isDate = (f: FieldInfo) => parseWhen(f.example, undefined, {}) !== null;
    const time = pick(fields, TIME_NAMES, isDate);
    let deviceId = pick(fields, DEVICE_NAMES, (f) => f.path !== time);
    if (!deviceId && fields.some((f) => f.path === '$chave') && list.endsWith('*')) deviceId = '$chave';
    const used = new Set([time, deviceId]);
    const values: GenericMap['values'] = [];
    for (const f of fields) {
      if (used.has(f.path) || f.path.startsWith('$pai.') || parseNumber(f.example) === null) continue;
      const name = plain(f.path.split('.').pop() ?? f.path);
      const rule = VALUE_NAMES.find(([re]) => re.test(name));
      if (rule && !values.some((v) => v.metric === rule[1])) values.push({ path: f.path, metric: rule[1], ...(rule[2] ? { factor: rule[2] } : {}) });
    }
    const main = values.find((v) => ['volume', 'energy', 'level_percent', 'level_cm'].includes(v.metric));
    // Valor ou data lidos só do primeiro item de uma lista: o certo é percorrer essa lista.
    const partial = [time, main?.path].some((p) => /(^|\.)\d+(\.|$)/.test(p ?? ''));
    const score = (deviceId ? 3 : 0) + (time ? 2 : 0) + (main ? 3 : 0) + Math.min(values.length, 3) * 0.2 - (partial ? 2 : 0);
    if (!best || score > best.score) best = { score, map: { list, deviceId: deviceId ?? '', time, values, decimal: 'auto', timeFormat: 'auto' }, fields };
  }
  return { map: best?.map ?? { list: '', deviceId: '', values: [] }, fields: best?.fields ?? [], lists };
}

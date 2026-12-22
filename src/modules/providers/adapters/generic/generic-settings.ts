import { AlertSeverity, DeviceKind } from '../../../../common/enums.js';
import { assertAllowedUrl } from '../../../../common/utils/safe-http.js';
import { BatchSettings } from '../../batch/object-store.js';
import { MqttSettings } from '../http-provider.adapter.js';

/** Um valor medido: de qual campo vem, o que é no SigmaPi e por quanto multiplicar (ex.: litros → m³ = 0,001). */
export interface ValueRule {
  path: string;
  metric: string;
  factor?: number;
  unit?: string;
}

/** Campo do provedor que indica um problema (vazamento, violação...). */
export interface AlarmRule {
  path: string;
  /** Valor que dispara. Vazio = qualquer valor "ligado" (true, 1, sim, texto). */
  equals?: string;
  code: string;
  message: string;
  severity: AlertSeverity;
}

/**
 * De onde sai cada informação. Caminhos usam ponto ("uplink.volume", "rx.0.rssi"); `*` percorre uma
 * lista ou os itens de um objeto; `$pai.` sobe um nível; `$chave` é o nome do item percorrido;
 * `$topico.N` é a parte N do tópico MQTT; `=texto` é um valor fixo.
 */
export interface GenericMap {
  list: string;
  deviceId: string;
  deviceName?: string;
  /** Vazio = usa a hora em que o dado chegou. */
  time?: string;
  /** Quando a hora vem num campo separado da data. */
  timeOfDay?: string;
  /** Um campo por grandeza (formato mais comum). */
  values: ValueRule[];
  /** Uma linha por grandeza: campo com o nome e campo com o valor; `values[].path` guarda o nome. */
  metricField?: string;
  valueField?: string;
  alarms?: AlarmRule[];
  latitude?: string;
  longitude?: string;
  address?: string;
  decimal?: 'auto' | 'comma' | 'point';
  timeFormat?: 'auto' | 'mdy';
  deviceKind?: DeviceKind.METER | DeviceKind.RESERVOIR;
}

export interface GenericRequest {
  method: 'GET' | 'POST';
  /** Caminho com a consulta, com campos trocados na hora: {{inicio|data}}, {{fim}}, {{dispositivo}}, {{pagina}}... */
  path: string;
  body?: string;
  /** Campo da resposta com o cursor ou o endereço da próxima página. */
  nextPath?: string;
}

export type GenericAuthType = 'none' | 'bearer' | 'header' | 'query' | 'basic' | 'login' | 'oauth2';

export interface GenericAuth {
  type: GenericAuthType;
  /** header/login: cabeçalho que leva o token (padrão Authorization). query: nome do parâmetro. */
  name?: string;
  /** Texto antes do token (padrão "Bearer" em login e oauth2). */
  scheme?: string;
  /** login/oauth2: caminho que devolve o token e onde ele vem na resposta. */
  tokenUrl?: string;
  loginBody?: string;
  tokenPath?: string;
  scope?: string;
}

export interface GenericHttp {
  auth: GenericAuth;
  readings: GenericRequest;
  devices?: GenericRequest & { list: string; deviceId: string; deviceName?: string };
  /** Sem consulta de dispositivos, a lista fixa usada em {{dispositivo}}. */
  deviceIds?: string[];
  initialBackfillHours: number;
  overlapMinutes: number;
}

export interface GenericConfig {
  /** Marca do equipamento ou do sistema, só para identificação. */
  brand?: string;
  template?: string;
  timezone?: string;
  http?: GenericHttp;
  webhook?: { auth: 'header' | 'url' | 'hmac'; header?: string };
  map?: GenericMap;
}

export interface GenericSettings {
  baseUrl?: string;
  generic: GenericConfig;
  mqtt?: MqttSettings;
  batch?: BatchSettings;
  limits: { pollIntervalMinutes: number };
  /** Tempo sem leitura até o dispositivo aparecer como offline. */
  offlineAfterMinutes: number;
}

export const MIN_POLL_MINUTES = 5;
const DEFAULT_OFFLINE_MINUTES = 26 * 60;

type Raw = Record<string, any>;
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
const str = (v: unknown, max = 300): string | undefined => {
  if (v === undefined || v === null) return undefined;
  const s = String(v).trim();
  if (s.length > max) throw new Error(`Texto longo demais na configuração: ${s.slice(0, 40)}...`);
  return s || undefined;
};
const num = (v: unknown, fallback: number, min: number, max: number): number => {
  const n = v === undefined || v === null || v === '' ? fallback : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
/** Tira chaves vazias, para o JSON guardado ficar só com o que foi preenchido. */
const compact = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

function parseMap(v: unknown): GenericMap | undefined {
  if (!v) return undefined;
  const m = obj(v);
  const values = (Array.isArray(m.values) ? m.values : []).slice(0, 50).flatMap((x: unknown): ValueRule[] => {
    const r = obj(x);
    const path = str(r.path);
    const metric = str(r.metric, 100);
    if (!path || !metric) return [];
    const factor = r.factor === undefined || r.factor === null || r.factor === '' ? 1 : Number(r.factor);
    if (!Number.isFinite(factor) || factor === 0) throw new Error(`Multiplicador inválido no campo ${path}`);
    return [compact({ path, metric, factor: factor === 1 ? undefined : factor, unit: str(r.unit, 20) })];
  });
  const alarms = (Array.isArray(m.alarms) ? m.alarms : []).slice(0, 30).flatMap((x: unknown): AlarmRule[] => {
    const r = obj(x);
    const path = str(r.path);
    if (!path) return [];
    const message = str(r.message) ?? path;
    const slug = message.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    return [
      compact({
        path,
        equals: str(r.equals, 100),
        code: str(r.code, 60) ?? (slug || 'alarme').slice(0, 60),
        message,
        severity: oneOf(r.severity, Object.values(AlertSeverity), AlertSeverity.WARNING),
      }),
    ];
  });
  const map: GenericMap = compact({
    list: str(m.list) ?? '',
    deviceId: str(m.deviceId) ?? '',
    deviceName: str(m.deviceName),
    time: str(m.time),
    timeOfDay: str(m.timeOfDay),
    values,
    metricField: str(m.metricField),
    valueField: str(m.valueField),
    alarms: alarms.length ? alarms : undefined,
    latitude: str(m.latitude),
    longitude: str(m.longitude),
    address: str(m.address),
    decimal: oneOf(m.decimal, ['auto', 'comma', 'point'] as const, 'auto'),
    timeFormat: oneOf(m.timeFormat, ['auto', 'mdy'] as const, 'auto'),
    deviceKind: m.deviceKind === DeviceKind.METER || m.deviceKind === DeviceKind.RESERVOIR ? m.deviceKind : undefined,
  });
  // Ainda sem mapear: a conexão pode ser salva assim, para receber a primeira mensagem e mapear depois.
  if (!map.deviceId && !values.length) return undefined;
  if (!map.deviceId) throw new Error('Informe o campo que identifica o medidor');
  if (!!map.metricField !== !!map.valueField) throw new Error('Informe os dois campos: o do nome da medição e o do valor');
  return map;
}

function parseRequest(v: unknown, what: string): GenericRequest | undefined {
  const r = obj(v);
  const path = str(r.path, 1000);
  if (!path) return undefined;
  if (/^[a-z]+:\/\//i.test(path) || path.startsWith('//')) throw new Error(`${what}: informe só o caminho, sem o endereço do servidor`);
  return compact({
    method: oneOf(r.method, ['GET', 'POST'] as const, 'GET'),
    path: path.startsWith('/') ? path : `/${path}`,
    body: str(r.body, 5000),
    nextPath: str(r.nextPath),
  });
}

function parseHttp(v: unknown): GenericHttp | undefined {
  if (!v) return undefined;
  const h = obj(v);
  const readings = parseRequest(h.readings, 'Consulta de leituras');
  if (!readings) throw new Error('Informe o caminho da consulta de leituras na API');
  const a = obj(h.auth);
  const auth: GenericAuth = compact({
    type: oneOf(a.type, ['none', 'bearer', 'header', 'query', 'basic', 'login', 'oauth2'] as const, 'none'),
    name: str(a.name, 100),
    scheme: str(a.scheme, 50),
    tokenUrl: str(a.tokenUrl, 1000),
    loginBody: str(a.loginBody, 2000),
    tokenPath: str(a.tokenPath),
    scope: str(a.scope),
  });
  if (auth.name && !/^[\w.-]+$/.test(auth.name)) throw new Error('Nome do cabeçalho ou parâmetro do token inválido');
  if ((auth.type === 'header' || auth.type === 'query') && !auth.name) throw new Error('Informe o nome do cabeçalho ou parâmetro que leva a chave');
  if (auth.type === 'login' || auth.type === 'oauth2') {
    if (!auth.tokenUrl) throw new Error('Informe o caminho que devolve o token');
    if (/^[a-z]+:\/\//i.test(auth.tokenUrl)) assertAllowedUrl(auth.tokenUrl);
  }
  const d = parseRequest(h.devices, 'Consulta de dispositivos');
  const deviceId = str(obj(h.devices).deviceId);
  if (d && !deviceId) throw new Error('Consulta de dispositivos: informe o campo que identifica o medidor');
  const deviceIds = (Array.isArray(h.deviceIds) ? h.deviceIds : []).map((x: unknown) => str(x, 200)).filter((x: string | undefined): x is string => !!x);
  if (deviceIds.length > 5000) throw new Error('Lista de medidores grande demais (máximo 5.000)');
  if (/\{\{\s*dispositivo/.test(readings.path + (readings.body ?? '')) && !d && !deviceIds.length) {
    throw new Error('A consulta usa {{dispositivo}}: informe a consulta de dispositivos ou a lista de medidores');
  }
  return compact({
    auth,
    readings,
    devices: d ? compact({ ...d, list: str(obj(h.devices).list) ?? '', deviceId: deviceId!, deviceName: str(obj(h.devices).deviceName) }) : undefined,
    deviceIds: deviceIds.length ? deviceIds : undefined,
    initialBackfillHours: num(h.initialBackfillHours, 72, 1, 24 * 90),
    overlapMinutes: num(h.overlapMinutes, 180, 0, 24 * 60 * 7),
  });
}

function parseMqtt(v: unknown): MqttSettings | undefined {
  if (!v) return undefined;
  const m = obj(v);
  const url = str(m.url, 500);
  const topics = (Array.isArray(m.topics) ? m.topics : []).map((t: unknown) => str(t)).filter((t: string | undefined): t is string => !!t);
  if (!url || !topics.length) throw new Error('MQTT: informe o endereço do broker e pelo menos um tópico');
  assertAllowedUrl(url, ['mqtts:', 'mqtt:', 'wss:', 'ws:']);
  const clientId = str(m.clientId, 100);
  return compact({
    url,
    topics: topics.slice(0, 50),
    clientId,
    qos: ([0, 1, 2] as const).find((q) => q === Number(m.qos)) ?? 1,
    // Sessão persistente só com clientId fixo, senão o broker não tem como guardar as mensagens.
    clean: !(m.clean === false && clientId),
  });
}

function parseBatch(v: unknown): BatchSettings | undefined {
  if (!v) return undefined;
  const b = obj(v);
  // "local" leria pastas do servidor, que é compartilhado entre as empresas.
  if (!['s3', 'azure', 'gcs'].includes(b.driver)) throw new Error('Arquivos: escolha AWS S3 (ou compatível), Azure Blob ou Google Cloud Storage');
  if (!str(b.bucket)) throw new Error('Arquivos: informe o bucket');
  for (const k of ['endpoint', 'accountUrl']) if (str(b[k])) assertAllowedUrl(str(b[k])!, ['https:']);
  return compact({
    driver: b.driver,
    bucket: str(b.bucket),
    prefix: str(b.prefix),
    region: str(b.region, 50),
    endpoint: str(b.endpoint),
    accountUrl: str(b.accountUrl),
    maxFilesPerRun: num(b.maxFilesPerRun, 50, 1, 500),
  });
}

/** Confere e limpa o que veio do painel: só chaves conhecidas são guardadas. Lança erro com a causa. */
export function parseGenericSettings(input: unknown): GenericSettings {
  const s = obj(input);
  const g = obj(s.generic);
  const http = parseHttp(g.http);
  const baseUrl = str(s.baseUrl, 500);
  if (http && !baseUrl) throw new Error('Informe o endereço da API');
  if (baseUrl) assertAllowedUrl(baseUrl);
  const timezone = str(g.timezone, 60);
  if (timezone) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    } catch {
      throw new Error(`Fuso horário desconhecido: ${timezone}`);
    }
  }
  const w = obj(g.webhook);
  const header = str(w.header, 100);
  if (header && !/^[\w-]+$/.test(header)) throw new Error('Nome do cabeçalho do webhook inválido');
  return compact({
    baseUrl,
    generic: compact({
      brand: str(g.brand, 100),
      template: str(g.template, 50),
      timezone,
      http,
      webhook: g.webhook ? compact({ auth: oneOf(w.auth, ['header', 'url', 'hmac'] as const, 'header'), header }) : undefined,
      map: parseMap(g.map),
    }),
    mqtt: parseMqtt(s.mqtt),
    batch: parseBatch(s.batch),
    limits: { pollIntervalMinutes: num(obj(s.limits).pollIntervalMinutes, 30, MIN_POLL_MINUTES, 24 * 60) },
    offlineAfterMinutes: num(s.offlineAfterMinutes, DEFAULT_OFFLINE_MINUTES, 30, 60 * 24 * 60),
  });
}

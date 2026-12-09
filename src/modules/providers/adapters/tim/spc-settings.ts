import { AlertSeverity, Metrics } from '../../../../common/enums.js';

/**
 * Configuração da integração com a SPC Manager (Nouvenn), plataforma usada pela TIM.
 *
 * A documentação oficial exige login (spc.nouvenn.com/docs). Por isso TUDO aqui pode ser
 * sobrescrito por conexão em `connection.settings` (mesclagem profunda), sem novo deploy:
 * caminhos dos endpoints, nomes dos parâmetros, nomes dos campos da resposta e limites.
 * Cada campo aceita uma lista de nomes candidatos: vale o primeiro presente no registro.
 */

/** Tipos de alarme da SPC Manager, já normalizados no SigmaPi. */
export type SpcAlarmKind = 'consumption_over_limit' | 'reverse_flow' | 'other';

export type FieldPath = string | string[];

export interface SpcFieldMap {
  /** Caminho da lista de registros na resposta ("" = a resposta já é a lista). */
  list: FieldPath;
  unitId: FieldPath;
  unitName: FieldPath;
  plantId: FieldPath;
  plantName: FieldPath;
  latitude: FieldPath;
  longitude: FieldPath;
  address: FieldPath;
  /** Data/hora da leitura (ISO, "dd/mm/aaaa hh:mm", epoch...). */
  time: FieldPath;
  /** Só a hora (0-23) quando a resposta não traz a data completa; a data vem da consulta. */
  hour: FieldPath;
  /** Lista de leituras dentro de um registro de unidade (ex.: { unitId, readings: [...] }). */
  nestedReadings: FieldPath;
  unit: FieldPath;
  alarmId: FieldPath;
  alarmType: FieldPath;
  alarmTime: FieldPath;
  alarmMessage: FieldPath;
  alarmValue: FieldPath;
  alarmLimit: FieldPath;
  healthStatus: FieldPath;
  healthMessage: FieldPath;
  healthServices: FieldPath;
  serviceName: FieldPath;
  serviceStatus: FieldPath;
}

export interface SpcSettings {
  baseUrl?: string;
  /** Fuso das datas que a SPC Manager devolve sem fuso e dos dias consultados. */
  timezone?: string;
  auth: {
    /** Cabeçalho que leva a chave. Ex.: "Authorization", "x-api-key". */
    header: string;
    /** Prefixo da chave no cabeçalho. Ex.: "Bearer" (vazio = só a chave). */
    scheme: string;
    /** Alternativa: nome do parâmetro de query com a chave (deixe vazio para usar cabeçalho). */
    queryParam: string;
  };
  endpoints: {
    /** Lista de unidades consumidoras (opcional; sem ela, as unidades vêm das leituras). */
    units: string;
    /** Leitura mais recente do dia por unidade consumidora. */
    latest: string;
    /** Leituras do dia, de hora em hora. */
    hourly: string;
    /** Alarmes do dia. */
    alarms: string;
    /** Status de saúde do serviço. */
    health: string;
  };
  params: {
    /** "day": um dia por consulta (parâmetro `date`). "range": período com `start`/`end`. */
    periodMode: 'day' | 'range';
    date: string;
    start: string;
    end: string;
    /** "date" = AAAA-MM-DD; "datetime" = ISO com fuso. */
    dateFormat: 'date' | 'datetime';
    unit: string;
    plant: string;
    /** Como enviar vários valores no mesmo filtro: "comma" (a,b,c) ou "separate" (uma consulta por valor). */
    multiValue: 'comma' | 'separate';
    /** Paginação (opcional): nomes dos parâmetros e tamanho da página. */
    page: string;
    pageSize: string;
    pageSizeValue: number;
    /** Página inicial (0 ou 1). */
    firstPage: number;
  };
  /** Filtros aplicados em todas as consultas: só estas plantas/unidades (vazio = todas). */
  filters: { plants: string[]; units: string[] };
  fields: SpcFieldMap;
  /** Campo da resposta -> métrica do SigmaPi. */
  metrics: Record<string, string>;
  /** Unidade de medida de cada métrica, quando a resposta não informa. */
  metricUnits: Record<string, string>;
  /** Texto do tipo de alarme na SPC Manager -> tipo normalizado. Comparação sem acento/maiúsculas. */
  alarmTypes: Record<string, SpcAlarmKind>;
  /** Criticidade de cada tipo de alarme. A SPC Manager não define criticidade: é regra do SigmaPi. */
  alarmSeverity: Record<SpcAlarmKind, AlertSeverity>;
  limits: {
    /** Intervalo mínimo entre coletas desta conexão. */
    pollIntervalMinutes: number;
    /** Máximo de chamadas à API por coleta. */
    maxRequestsPerRun: number;
    /** Espera mínima entre duas chamadas seguidas. */
    minRequestIntervalMs: number;
    timeoutMs: number;
    /** Dias anteriores a hoje buscados na primeira coleta. */
    backfillDays: number;
    /** Nunca buscar mais que isto para trás, mesmo após dias sem coleta. */
    maxCatchUpDays: number;
  };
}

export const SPC_DEFAULTS: SpcSettings = {
  baseUrl: process.env.TIM_SPC_BASE_URL ?? 'https://spc.nouvenn.com/api',
  auth: { header: 'Authorization', scheme: 'Bearer', queryParam: '' },
  endpoints: {
    units: '',
    latest: '/readings/latest',
    hourly: '/readings/hourly',
    alarms: '/alarms',
    health: '/health',
  },
  params: {
    periodMode: 'day',
    date: 'date',
    start: 'startDate',
    end: 'endDate',
    dateFormat: 'date',
    unit: 'unitId',
    plant: 'plantId',
    multiValue: 'comma',
    page: '',
    pageSize: '',
    pageSizeValue: 500,
    firstPage: 1,
  },
  filters: { plants: [], units: [] },
  fields: {
    list: ['data', 'items', 'results', 'content', ''],
    unitId: ['unitId', 'unit_id', 'consumerUnitId', 'consumer_unit_id', 'consumerUnit.id', 'unidadeConsumidoraId', 'uc', 'deviceId', 'serial', 'id'],
    unitName: ['unitName', 'unit_name', 'consumerUnitName', 'consumerUnit.name', 'unidadeConsumidora', 'name', 'nome', 'description'],
    plantId: ['plantId', 'plant_id', 'plant.id', 'plantaId', 'planta.id'],
    plantName: ['plantName', 'plant_name', 'plant.name', 'planta', 'planta.nome'],
    latitude: ['latitude', 'lat', 'location.latitude'],
    longitude: ['longitude', 'lng', 'lon', 'location.longitude'],
    address: ['address', 'endereco', 'location.address'],
    time: ['timestamp', 'readingDate', 'reading_date', 'dateTime', 'datetime', 'date', 'data', 'time', 'createdAt'],
    hour: ['hour', 'hora'],
    nestedReadings: ['readings', 'leituras', 'hours', 'values'],
    unit: ['measurementUnit', 'unitOfMeasure', 'uom', 'unidadeMedida'],
    alarmId: ['alarmId', 'alarm_id', 'eventId', 'id'],
    alarmType: ['type', 'alarmType', 'alarm_type', 'tipo', 'event', 'code', 'name'],
    alarmTime: ['timestamp', 'alarmDate', 'dateTime', 'date', 'createdAt', 'detectedAt'],
    alarmMessage: ['message', 'description', 'descricao', 'mensagem'],
    alarmValue: ['value', 'consumption', 'consumo', 'totalConsumption'],
    alarmLimit: ['limit', 'threshold', 'limite'],
    healthStatus: ['status', 'state', 'health', 'healthy'],
    healthMessage: ['message', 'description', 'detail'],
    healthServices: ['services', 'components', 'checks', 'details'],
    serviceName: ['name', 'service', 'component', 'id'],
    serviceStatus: ['status', 'state', 'healthy'],
  },
  metrics: {
    totalizer: Metrics.VOLUME,
    totalizador: Metrics.VOLUME,
    reading: Metrics.VOLUME,
    leitura: Metrics.VOLUME,
    volume: Metrics.VOLUME,
    accumulatedVolume: Metrics.VOLUME,
    consumption: 'consumption',
    consumo: 'consumption',
    hourlyConsumption: 'consumption',
    flow: Metrics.FLOW,
    vazao: Metrics.FLOW,
    pulses: 'pulses',
    pulsos: 'pulses',
    reversePulses: 'reverse_pulses',
    battery: Metrics.BATTERY,
    bateria: Metrics.BATTERY,
    rssi: Metrics.SIGNAL,
    signal: Metrics.SIGNAL,
  },
  metricUnits: { [Metrics.VOLUME]: 'm³', consumption: 'm³', [Metrics.FLOW]: 'm³/h', [Metrics.BATTERY]: '%' },
  alarmTypes: {
    consumption_over_limit: 'consumption_over_limit',
    consumo_acima_do_limite: 'consumption_over_limit',
    consumo_acima_limite: 'consumption_over_limit',
    consumption_limit: 'consumption_over_limit',
    limit_exceeded: 'consumption_over_limit',
    reverse_flow: 'reverse_flow',
    fluxo_reverso: 'reverse_flow',
    ccw: 'reverse_flow',
  },
  alarmSeverity: {
    consumption_over_limit: AlertSeverity.WARNING,
    reverse_flow: AlertSeverity.CRITICAL,
    other: AlertSeverity.WARNING,
  },
  limits: {
    pollIntervalMinutes: 15,
    maxRequestsPerRun: 40,
    minRequestIntervalMs: 1000,
    timeoutMs: 20000,
    backfillDays: 1,
    maxCatchUpDays: 7,
  },
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Mescla em profundidade: objetos são combinados, listas e valores simples são substituídos. */
export function deepMerge<T>(base: T, override: unknown): T {
  if (!isPlainObject(override)) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(override)) {
    if (v === undefined) continue;
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v) : v;
  }
  return out as T;
}

export function resolveSpcSettings(custom: Record<string, unknown> | undefined): SpcSettings {
  // Compatibilidade: conexões antigas da TIM guardavam baseUrl/authHeader/authScheme na raiz.
  const legacy: Record<string, unknown> = {};
  if (custom?.authHeader || custom?.authScheme !== undefined) {
    legacy.auth = { header: custom?.authHeader ?? SPC_DEFAULTS.auth.header, scheme: custom?.authScheme ?? SPC_DEFAULTS.auth.scheme };
  }
  return deepMerge(deepMerge(SPC_DEFAULTS, legacy), custom ?? {});
}

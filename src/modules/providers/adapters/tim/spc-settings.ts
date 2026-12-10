import { AlertSeverity, Metrics } from '../../../../common/enums.js';

/**
 * Integração com a SPC Manager (Nouvenn), plataforma usada pela TIM.
 * Documentação (exige login): https://spc.nouvenn.com/docs/manual/category/integração-api-1
 *
 * Todas as rotas de consulta são POST com o corpo { "Parametro": { "DataMedicao": "AAAA-MM-DD",
 * "CodInstalacao": "..." } }; sem CodInstalacao a resposta traz todas as unidades consumidoras
 * do escopo da chave (o escopo — cliente, planta, bloco ou instalação — é definido ao criar a chave).
 *
 * Tudo aqui pode ser sobrescrito por conexão em `connection.settings` (mesclagem profunda).
 */

/** Tipos de alarme da SPC Manager, já normalizados no SigmaPi. */
export type SpcAlarmKind = 'consumption_over_limit' | 'reverse_flow' | 'other';

export interface SpcSettings {
  baseUrl?: string;
  /** Fuso usado quando a resposta não informa `region` (ex.: "UTC-3"). */
  timezone?: string;
  auth: {
    /** Cabeçalho que leva a chave. */
    header: string;
    /** Prefixo da chave no cabeçalho (vazio = só a chave). */
    scheme: string;
  };
  endpoints: {
    /** Leitura consolidada do dia (a mais recente de cada unidade). Usada no teste de conexão. */
    latest: string;
    /** Todas as leituras do dia, de hora em hora. A leitura consolidada é a mais recente de cada unidade. */
    detail: string;
    /** Alarmes do dia (LimiteConsumo e FluxoReverso). */
    alarms: string;
    /**
     * Health check (GET). Começando com "/", é relativo ao host da URL base
     * (https://spc-api.nouvenn.com/external-integration/health/live). Vazio = sem consulta de saúde.
     */
    health: string;
  };
  /** Método HTTP das rotas de consulta. A SPC Manager usa POST com o corpo `Parametro`. */
  method: 'POST' | 'GET';
  request: {
    /** Objeto que envolve os parâmetros no corpo ("" = parâmetros na raiz). */
    wrapper: string;
    date: string;
    unit: string;
  };
  /** Só estas unidades consumidoras (CodInstalacao). Vazio = todas do escopo da chave. */
  filters: { units: string[] };
  fields: {
    region: string;
    list: string;
    date: string;
    hour: string;
    unitId: string;
    unitName: string;
    reading: string;
    unit: string;
    deviceSerial: string;
    meterSerial: string;
    lastCommDate: string;
    lastCommHour: string;
    alarmLists: Record<string, SpcAlarmKind>;
    alarmCode: string;
    alarmDescription: string;
    limit: string;
    consumption: string;
    excess: string;
    volume: string;
    healthStatus: string;
    healthDependencies: string;
  };
  /** Unidade da leitura (campo `Unidade`) -> métrica do SigmaPi. */
  unitMetrics: Record<string, string>;
  /** CodigoAlarme da SPC Manager -> código do alerta no SigmaPi. */
  alarmCodes: Record<string, string>;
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
  baseUrl: process.env.TIM_SPC_BASE_URL ?? 'https://spc-api.nouvenn.com/external-integration/api/v1',
  auth: { header: 'X-Api-Key', scheme: '' },
  endpoints: {
    latest: '/measurement',
    detail: '/measurement-detail',
    alarms: '/alarms',
    health: '/external-integration/health/live',
  },
  method: 'POST',
  request: { wrapper: 'Parametro', date: 'DataMedicao', unit: 'CodInstalacao' },
  filters: { units: [] },
  fields: {
    region: 'region',
    list: 'Medicao',
    date: 'DataMedicao',
    hour: 'HoraMedicao',
    unitId: 'CodInstalacao',
    unitName: 'NomeInstalacao',
    reading: 'LeituraMecanico',
    unit: 'Unidade',
    deviceSerial: 'NumeroSerieDispositivo',
    meterSerial: 'NumeroSerieMedidor',
    lastCommDate: 'DataUltimaComunicacao',
    lastCommHour: 'HoraUltimaComunicacao',
    alarmLists: { LimiteConsumo: 'consumption_over_limit', FluxoReverso: 'reverse_flow' },
    alarmCode: 'CodigoAlarme',
    alarmDescription: 'Descricao',
    limit: 'Limite',
    consumption: 'Consumo',
    excess: 'Excedente',
    volume: 'Volume',
    healthStatus: 'service.status',
    healthDependencies: 'dependencies',
  },
  unitMetrics: { m3: Metrics.VOLUME, 'm³': Metrics.VOLUME, kwh: Metrics.ENERGY },
  alarmCodes: {
    MAX_CONSUMPTION_DAILY: 'consumption_over_limit',
    MAX_CONSUMPTION_MONTHLY: 'consumption_over_limit_monthly',
    REVERSE_FLOW: 'reverse_flow',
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
    timeoutMs: 30000,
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
  return deepMerge(SPC_DEFAULTS, custom ?? {});
}

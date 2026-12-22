/** Tipo de dispositivo monitorado. */
export enum DeviceKind {
  METER = 'meter',
  RESERVOIR = 'reservoir',
  GATEWAY = 'gateway',
  OTHER = 'other',
}

export enum DeviceStatus {
  ONLINE = 'online',
  OFFLINE = 'offline',
  UNKNOWN = 'unknown',
}

/** Grandeza medida por um medidor. */
export enum MeterUtility {
  WATER = 'water',
  ENERGY = 'energy',
  GAS = 'gas',
}

export enum AlertSeverity {
  INFO = 'info',
  WARNING = 'warning',
  CRITICAL = 'critical',
}

export enum AlertStatus {
  OPEN = 'open',
  ACKNOWLEDGED = 'acknowledged',
  RESOLVED = 'resolved',
}

export enum AlertCondition {
  GT = 'gt',
  GTE = 'gte',
  LT = 'lt',
  LTE = 'lte',
  EQ = 'eq',
  NEQ = 'neq',
  /** Sem leitura do dispositivo há mais de `threshold` segundos. */
  NO_DATA = 'no_data',
}

/**
 * Métricas normalizadas. Todo adaptador de provedor converte as leituras
 * para estes nomes, assim alertas e relatórios funcionam para qualquer provedor.
 */
export const Metrics = {
  /** Volume acumulado (m³) — totalizador do medidor de água/gás. */
  VOLUME: 'volume',
  /** Vazão instantânea (m³/h). */
  FLOW: 'flow',
  /** Energia acumulada (kWh). */
  ENERGY: 'energy',
  /** Potência instantânea (kW). */
  POWER: 'power',
  /** Nível do reservatório em centímetros. */
  LEVEL_CM: 'level_cm',
  /** Nível do reservatório em percentual (0–100). */
  LEVEL_PERCENT: 'level_percent',
  PRESSURE: 'pressure',
  TEMPERATURE: 'temperature',
  BATTERY: 'battery',
  SIGNAL: 'signal',
  /** Regra de consumo: consumo do medidor desde a meia-noite (na unidade do medidor). Calculado, não é leitura. */
  CONSUMPTION_TODAY: 'consumption_today',
  /** Regra de consumo: soma do consumo de água do condomínio desde a meia-noite (m³). Exige condominiumId. */
  CONDO_CONSUMPTION_TODAY: 'condo_consumption_today',
  /**
   * Regra de reservatório: faixa do nível pelas faixas do próprio reservatório
   * (0 = crítico, 1 = baixo, 2 = normal, 3 = alto, 4 = transbordo). Calculado a cada leitura de nível.
   */
  RESERVOIR_BAND: 'reservoir_band',
  /**
   * Regra de padrão: quanto o dispositivo está fora do próprio padrão de consumo (aprendido do
   * histórico). O limite da regra é a sensibilidade: 1,5 alta, 2 normal, 3 baixa. Calculado a cada hora.
   */
  PATTERN_SCORE: 'pattern_score',
} as const;

/** Ordem das faixas usada na métrica reservoir_band. */
export const RESERVOIR_BANDS = ['critical', 'low', 'normal', 'high', 'overflow'] as const;

export type MetricName = (typeof Metrics)[keyof typeof Metrics] | string;

/** Escopos das chaves de API pública. */
export enum ApiScope {
  READ_DEVICES = 'devices:read',
  /** Condomínios e unidades, com nome e contato dos responsáveis. */
  READ_CONDOMINIUMS = 'condominiums:read',
  READ_READINGS = 'readings:read',
  READ_ALERTS = 'alerts:read',
  WRITE_ALERTS = 'alerts:write',
  READ_REPORTS = 'reports:read',
  REALTIME = 'realtime',
}

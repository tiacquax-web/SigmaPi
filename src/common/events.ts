import { AlertSeverity, AlertStatus } from './enums.js';

/** Nomes dos eventos internos (EventEmitter). */
export const Events = {
  READINGS_INGESTED: 'readings.ingested',
  ALERT_OPENED: 'alert.opened',
  ALERT_UPDATED: 'alert.updated',
  DEVICE_STATUS_CHANGED: 'device.status_changed',
  CONNECTION_CHANGED: 'connection.changed',
  /** Resumo diário de um condomínio (consumo, vazamentos, alertas, reservatórios). */
  CONDO_DIGEST: 'condominium.digest',
  /** Suspeita de vazamento numa unidade (consumo contínuo de madrugada). */
  LEAK_SUSPECTED: 'insight.leak_suspected',
  /** Relatório de consumo do período (rateio) enviado aos responsáveis. */
  CONSUMPTION_REPORT: 'condominium.consumption_report',
  /** Ciclo da cobrança individual fechado: valor de cada unidade. */
  BILLING_CLOSED: 'condominium.billing_closed',
} as const;

export interface ReadingEventItem {
  deviceId: string;
  time: Date;
  metric: string;
  value: number;
  unit?: string | null;
}

export interface ReadingsIngestedEvent {
  connectionId: string;
  readings: ReadingEventItem[];
}

export interface AlertEvent {
  id: string;
  ruleId: string | null;
  /** Nulo em alertas do condomínio inteiro (ex.: consumo total do dia). */
  deviceId: string | null;
  condominiumId: string | null;
  severity: AlertSeverity;
  status: AlertStatus;
  source: 'rule' | 'provider';
  code: string | null;
  message: string;
  value: number | null;
  triggeredAt: Date;
}

export interface DeviceStatusEvent {
  deviceId: string;
  status: string;
  lastSeenAt: Date | null;
}

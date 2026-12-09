import { AlertSeverity, AlertStatus } from './enums.js';

/** Nomes dos eventos internos (EventEmitter). */
export const Events = {
  READINGS_INGESTED: 'readings.ingested',
  ALERT_OPENED: 'alert.opened',
  ALERT_UPDATED: 'alert.updated',
  DEVICE_STATUS_CHANGED: 'device.status_changed',
  CONNECTION_CHANGED: 'connection.changed',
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
  deviceId: string;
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

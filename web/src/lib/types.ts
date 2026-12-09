export type DeviceKind = 'meter' | 'reservoir' | 'gateway' | 'other';
export type DeviceStatus = 'online' | 'offline' | 'unknown';
export type Severity = 'info' | 'warning' | 'critical';
export type AlertStatus = 'open' | 'acknowledged' | 'resolved';
export type Role = 'viewer' | 'operator' | 'admin';
export type Bucket = '5 minutes' | '15 minutes' | '1 hour' | '1 day' | '1 week' | '1 month';

export interface SessionUser {
  id: string | null;
  name: string;
  email?: string;
  role: Role;
}

export interface DeviceLocation {
  latitude?: number;
  longitude?: number;
  address?: string;
  site?: string;
}

export interface Device {
  id: string;
  connectionId: string;
  externalId: string;
  name: string;
  kind: DeviceKind;
  status: DeviceStatus;
  lastSeenAt: string | null;
  location: DeviceLocation | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface Paged<T> {
  total: number;
  items: T[];
}

export interface LatestReading {
  deviceId: string;
  metric: string;
  time: string;
  value: number;
  unit: string | null;
}

export interface SeriesPoint {
  time: string;
  avg: number;
  min: number;
  max: number;
  last: number;
  count: number;
}

export interface RawReading {
  time: string;
  metric: string;
  value: number;
  unit: string | null;
}

export interface Meter {
  id: string;
  deviceId: string | null;
  code: string;
  name: string;
  utility: 'water' | 'energy' | 'gas';
  unit: string;
  consumerUnit: string | null;
  groupName: string | null;
  multiplier: number;
  active: boolean;
  latest?: { time: string; value: number; unit: string } | null;
}

export interface ReservoirState {
  levelPercent: number | null;
  volumeLiters: number | null;
  status: 'low' | 'normal' | 'high' | 'unknown';
  measuredAt: string | null;
}

export interface Reservoir {
  id: string;
  deviceId: string | null;
  name: string;
  groupName: string | null;
  capacityLiters: number;
  heightCm: number | null;
  minLevelPercent: number;
  maxLevelPercent: number;
  active: boolean;
  state?: ReservoirState;
}

export interface Alert {
  id: string;
  ruleId: string | null;
  deviceId: string;
  severity: Severity;
  status: AlertStatus;
  message: string;
  value: number | null;
  triggeredAt: string;
  acknowledgedAt?: string | null;
  acknowledgedBy?: string | null;
  resolvedAt?: string | null;
  /** rule = regra do SigmaPi; provider = alarme enviado pelo provedor. */
  source?: 'rule' | 'provider';
  code?: string | null;
}

export type AlertCondition = 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq' | 'no_data';

export interface AlertRule {
  id: string;
  name: string;
  deviceId: string | null;
  deviceKind: DeviceKind | null;
  metric: string;
  condition: AlertCondition;
  threshold: number;
  severity: Severity;
  autoResolve: boolean;
  notify: { emails?: string[]; webhookUrls?: string[] };
  enabled: boolean;
}

export interface Overview {
  generatedAt: string;
  devices: { kind: DeviceKind; status: DeviceStatus; total: number }[];
  openAlerts: { severity: Severity; total: number }[];
  ingestion: { last_hour: number; devices_reporting: number };
  consumption: { todayUntilNow: number; yesterdaySamePeriod: number; variationPercent: number | null };
}

export interface LeakSuspect {
  meterId: string;
  code: string;
  name: string;
  consumerUnit: string | null;
  minNightHourly: number;
  estimatedDailyLoss: number;
  unit: string;
  nightsAnalyzed: number;
}

export interface ConsumptionAnomaly {
  meterId: string;
  code: string;
  name: string;
  today: number;
  baseline: number;
  ratio: number;
  type: 'acima_do_normal' | 'abaixo_do_normal';
  unit: string;
}

export interface ReservoirForecast {
  reservoirId: string;
  name: string;
  levelPercent: number | null;
  trendPercentPerHour: number | null;
  trendLitersPerHour: number | null;
  hoursToMinimum: number | null;
  hoursToEmpty: number | null;
  status: 'sem_dados' | 'esvaziando' | 'enchendo' | 'estavel';
}

export interface ProviderInfo {
  code: string;
  name: string;
  pull: boolean;
  webhook: boolean;
}

export interface Connection {
  id: string;
  providerCode: string;
  name: string;
  enabled: boolean;
  settings: Record<string, unknown>;
  lastSyncAt: string | null;
  lastError: string | null;
  createdAt: string;
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  enabled: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface WebhookSub {
  id: string;
  name: string;
  url: string;
  events: string[];
  enabled: boolean;
  lastStatus: string | null;
  lastDeliveryAt: string | null;
  secret?: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface ConsumptionReport {
  period: { from: string; to: string; bucket: Bucket };
  totals: { meterId: string; code: string; name: string; total: number; unit: string }[];
  rows: Record<string, string | number | null>[];
}

export interface TableReport {
  period: { from: string; to: string; bucket?: Bucket };
  rows: Record<string, string | number | null>[];
}

/** Eventos do Socket.IO /realtime. */
export interface ReadingEvent {
  deviceId: string;
  time: string;
  metric: string;
  value: number;
  unit?: string | null;
}
export interface DeviceStatusEvent {
  deviceId: string;
  status: DeviceStatus;
  lastSeenAt: string | null;
}

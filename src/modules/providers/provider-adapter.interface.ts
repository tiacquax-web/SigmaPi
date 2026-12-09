import { AlertSeverity, DeviceKind, DeviceStatus } from '../../common/enums.js';
import { ProviderConnection } from './entities/provider-connection.entity.js';

/** Dispositivo no formato normalizado do SigmaPi. */
export interface NormalizedDevice {
  externalId: string;
  name?: string;
  kind?: DeviceKind;
  status?: DeviceStatus;
  location?: { latitude?: number; longitude?: number; address?: string; site?: string };
  metadata?: Record<string, unknown>;
}

/** Leitura no formato normalizado do SigmaPi. */
export interface NormalizedReading {
  externalDeviceId: string;
  time: Date;
  /** Nome normalizado (ver `Metrics` em common/enums.ts). */
  metric: string;
  value: number;
  unit?: string | null;
  raw?: Record<string, unknown>;
}

export interface ProviderContext {
  connection: ProviderConnection;
  credentials: Record<string, string>;
  settings: Record<string, unknown>;
}

export interface WebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
  rawBody?: Buffer;
}

export interface WebhookParseResult {
  devices: NormalizedDevice[];
  readings: NormalizedReading[];
}

export interface ProviderCapabilities {
  /** O SigmaPi busca dados periodicamente na API do provedor. */
  pull: boolean;
  /** O provedor envia dados ao SigmaPi via webhook. */
  webhook: boolean;
  /** O provedor grava arquivos (CSV/Parquet) num bucket que o SigmaPi lê. */
  batch?: boolean;
  /** O provedor publica mensagens num broker MQTT que o SigmaPi assina. */
  mqtt?: boolean;
}

/** Alarme gerado pelo próprio provedor/dispositivo (ex.: vazamento, fraude magnética). */
export interface NormalizedAlarm {
  externalDeviceId: string;
  code: string;
  severity: AlertSeverity;
  message: string;
  time: Date;
  raw?: Record<string, unknown>;
}

export type BatchFileKind = 'readings' | 'inventory' | 'latest' | 'alarms' | 'ignored';

export interface BatchParseResult {
  kind: BatchFileKind;
  devices: NormalizedDevice[];
  readings: NormalizedReading[];
  alarms: NormalizedAlarm[];
}

/**
 * Contrato de um adaptador de provedor. Para integrar um novo sistema de medição,
 * crie uma classe que implemente esta interface e registre-a em providers.module.ts.
 */
export interface ProviderAdapter {
  readonly code: string;
  readonly displayName: string;
  readonly capabilities: ProviderCapabilities;
  /** Configurações padrão, mescladas com `connection.settings`. */
  readonly defaultSettings: object;

  /** Testa credenciais/conectividade. Lança erro se falhar. */
  testConnection(ctx: ProviderContext): Promise<void>;

  /** Lista os dispositivos da conta no provedor. */
  listDevices(ctx: ProviderContext): Promise<NormalizedDevice[]>;

  /** Busca leituras novas desde `since` (null = carga inicial). */
  fetchReadings(ctx: ProviderContext, since: Date | null): Promise<NormalizedReading[]>;

  /** Valida autenticidade de um webhook recebido. */
  verifyWebhook(ctx: ProviderContext, req: WebhookRequest): boolean;

  /** Converte o corpo de um webhook em dispositivos/leituras normalizados. */
  parseWebhook(ctx: ProviderContext, req: WebhookRequest): WebhookParseResult;

  /** Converte as linhas de um arquivo entregue em bucket (integração Batch). */
  parseBatchFile?(ctx: ProviderContext, fileName: string, rows: Record<string, unknown>[]): BatchParseResult;

  /** Converte uma mensagem recebida do broker MQTT. */
  parseMqttMessage?(ctx: ProviderContext, topic: string, payload: Buffer): WebhookParseResult;
}

export const PROVIDER_ADAPTERS = Symbol('PROVIDER_ADAPTERS');

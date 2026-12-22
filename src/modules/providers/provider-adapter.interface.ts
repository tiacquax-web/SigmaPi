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
  query?: Record<string, unknown>;
}

export interface WebhookParseResult {
  devices: NormalizedDevice[];
  readings: NormalizedReading[];
  alarms?: NormalizedAlarm[];
  /** Por que parte da mensagem não virou leitura. */
  warnings?: string[];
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
  /** Integração de saída: o SigmaPi ENVIA dados a outro sistema, não coleta. */
  outbound?: boolean;
}

/** Alarme gerado pelo próprio provedor/dispositivo (ex.: vazamento, fraude magnética). */
export interface NormalizedAlarm {
  externalDeviceId: string;
  code: string;
  severity: AlertSeverity;
  message: string;
  time: Date;
  /** O provedor já informou que o alarme normalizou: o alerta é encerrado no SigmaPi. */
  resolved?: boolean;
  raw?: Record<string, unknown>;
}

/**
 * Reservatório cadastrado no próprio provedor (ex.: widget de reservatório do supervisório da
 * Metam), ligado ao dispositivo do sensor de nível. Cria ou atualiza o reservatório no SigmaPi.
 */
export interface NormalizedReservoir {
  /** Dispositivo do sensor de nível. */
  externalDeviceId: string;
  name: string;
  groupName?: string | null;
  capacityLiters?: number | null;
  heightCm?: number | null;
  /** Faixas em % do reservatório. */
  thresholds?: { criticalPercent?: number | null; lowPercent?: number | null; highPercent?: number | null; overflowPercent?: number | null };
  /** Nome que o provedor dá a cada faixa (ex.: "CUIDADO TRANSBORDO"). */
  labels?: { critical?: string | null; low?: string | null; high?: string | null; overflow?: string | null };
  fireReservePercent?: number | null;
  /** Cria o reservatório se ainda não existir um ligado a este sensor. */
  create: boolean;
  /** Atualiza capacidade, altura e faixas (respeitando quem desligou a sincronização). */
  sync: boolean;
  /** Dados ao vivo do provedor (nível, tendência, consumo, situação), guardados como estão. */
  live?: Record<string, unknown>;
}

/** Situação do serviço do provedor (quando a API dele informa). */
export type ProviderHealthStatus = 'ok' | 'degraded' | 'down' | 'unknown';

export interface ProviderHealth {
  status: ProviderHealthStatus;
  checkedAt: string;
  message?: string | null;
  /** Serviços individuais informados pelo provedor (API, coleta, banco...). */
  services?: { name: string; status: ProviderHealthStatus; message?: string | null }[];
  /** Resumo da última coleta pela API (o que veio e, se nada entrou, por quê). */
  collect?: {
    at: string;
    requests: number;
    /** Linhas de medição recebidas. */
    rows: number;
    readings: number;
    units: number;
    note?: string | null;
  };
}

/** O que o teste de conexão verificou de fato (mostrado no painel). */
export interface ConnectionTestReport {
  /** Frases curtas, uma por verificação feita. */
  checks: string[];
  health?: ProviderHealth;
  details?: Record<string, unknown>;
}

export interface CollectCursor {
  /** Leitura mais recente já recebida. */
  since: Date | null;
  /** Última coleta concluída. */
  lastSyncAt: Date | null;
}

export interface CollectResult {
  devices: NormalizedDevice[];
  readings: NormalizedReading[];
  alarms: NormalizedAlarm[];
  health?: ProviderHealth;
  /** Chamadas feitas à API do provedor nesta rodada. */
  requests?: number;
  /** Reservatórios cadastrados no provedor. */
  reservoirs?: NormalizedReservoir[];
  /** Avisos que não impedem a coleta (ex.: limite de chamadas atingido, restante fica para depois). */
  warnings?: string[];
}

export type BatchFileKind = 'readings' | 'inventory' | 'latest' | 'alarms' | 'ignored';

export interface BatchParseResult {
  kind: BatchFileKind;
  devices: NormalizedDevice[];
  readings: NormalizedReading[];
  alarms: NormalizedAlarm[];
  /** Avisos de leitura (linhas descartadas, colunas não reconhecidas), mostrados em "Arquivos". */
  warnings?: string[];
}

/**
 * Contrato de um adaptador de provedor. Para integrar um novo sistema de medição,
 * crie uma classe que implemente esta interface e registre-a em providers.module.ts.
 */
export interface ProviderAdapter {
  readonly code: string;
  readonly displayName: string;
  readonly capabilities: ProviderCapabilities;
  /** Só a administração da plataforma vê e usa; para as empresas clientes é como se não existisse. */
  readonly platformOnly?: boolean;
  /** Textos do painel (integrações de saída). */
  readonly panel?: OutboundPanelText;
  /** Configurações padrão, mescladas com `connection.settings`. */
  readonly defaultSettings: object;

  /** Confere e limpa as configurações antes de salvar. Lança erro com a causa, mostrada no painel. */
  prepareSettings?(settings: Record<string, unknown>): Promise<Record<string, unknown>>;

  /** false = esta conexão só recebe dados (webhook, MQTT, arquivos), não há o que consultar. */
  shouldPull?(ctx: ProviderContext): boolean;

  /** Testa credenciais/conectividade. Lança erro se falhar; pode devolver o que foi verificado. */
  testConnection(ctx: ProviderContext): Promise<void | ConnectionTestReport>;

  /** Lista os dispositivos da conta no provedor. */
  listDevices(ctx: ProviderContext): Promise<NormalizedDevice[]>;

  /** Busca leituras novas desde `since` (null = carga inicial). */
  fetchReadings(ctx: ProviderContext, since: Date | null): Promise<NormalizedReading[]>;

  /**
   * Coleta completa numa rodada só (dispositivos, leituras, alarmes e saúde), dividindo o
   * mesmo limite de chamadas. Quando existe, substitui listDevices + fetchReadings na coleta.
   */
  collect?(ctx: ProviderContext, cursor: CollectCursor): Promise<CollectResult>;

  /** Consulta o status de saúde do serviço do provedor. */
  checkHealth?(ctx: ProviderContext): Promise<ProviderHealth>;

  /**
   * Intervalo mínimo entre coletas desta conexão, em minutos (respeita limites do provedor).
   * Sem valor, a conexão é coletada a cada rodada do cron.
   */
  pollIntervalMinutes?(ctx: ProviderContext): number | undefined;

  /** Valida autenticidade de um webhook recebido. */
  verifyWebhook(ctx: ProviderContext, req: WebhookRequest): boolean;

  /** Converte o corpo de um webhook em dispositivos/leituras normalizados. */
  parseWebhook(ctx: ProviderContext, req: WebhookRequest): WebhookParseResult;

  /** Converte as linhas de um arquivo entregue em bucket (integração Batch). */
  parseBatchFile?(ctx: ProviderContext, fileName: string, rows: Record<string, unknown>[]): BatchParseResult;

  /** Converte uma mensagem recebida do broker MQTT. */
  parseMqttMessage?(ctx: ProviderContext, topic: string, payload: Buffer): WebhookParseResult;
}

/** Textos do formulário de uma integração de saída. Vêm da API para não irem no código do painel. */
export interface OutboundPanelText {
  title: string;
  intro: string;
  keyLabel: string;
  baseUrl: string;
  metersIntro: string;
}

export const PROVIDER_ADAPTERS = Symbol('PROVIDER_ADAPTERS');

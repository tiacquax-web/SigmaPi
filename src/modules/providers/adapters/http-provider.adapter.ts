import { Logger } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import { createHmac, timingSafeEqual } from 'crypto';
import {
  ConnectionTestReport,
  NormalizedDevice,
  NormalizedReading,
  ProviderAdapter,
  ProviderCapabilities,
  ProviderContext,
  WebhookParseResult,
  WebhookRequest,
} from '../provider-adapter.interface.js';
import { FieldMap, MapperSettings, getPath, mapDevices, mapReadings, toList } from './payload-mapper.js';
import { BatchSettings } from '../batch/object-store.js';

export interface HttpProviderSettings extends MapperSettings {
  baseUrl?: string;
  devicesPath?: string;
  readingsPath?: string;
  /** Nome do parâmetro de query com o início do período. */
  sinceParam?: string;
  /** Nome do parâmetro de query com o fim do período. */
  untilParam?: string;
  /** Janela da carga inicial, em horas. */
  initialBackfillHours?: number;
  authHeader?: string;
  authScheme?: string;
  /** Cabeçalho onde o provedor envia a assinatura/token do webhook. */
  webhookSignatureHeader?: string;
  /** "token": compara o cabeçalho com o segredo. "hmac-sha256": assina o corpo bruto. */
  webhookAuth?: 'token' | 'hmac-sha256' | 'none';
  timeoutMs?: number;
  /** Integração Batch: canal de entrega (bucket) onde o provedor grava arquivos. */
  batch?: BatchSettings;
  /** Integração MQTT: broker e tópicos a assinar. */
  mqtt?: MqttSettings;
}

export interface MqttSettings {
  /** Ex.: mqtts://broker.exemplo.com:8883 */
  url: string;
  topics: string[];
  clientId?: string;
  /** O broker exige clientId igual ao usuário (ex.: SPC Manager). */
  clientIdFromUsername?: boolean;
  qos?: 0 | 1 | 2;
  /**
   * false = sessão persistente: com clientId fixo, o broker guarda as mensagens (QoS 1)
   * enquanto o SigmaPi estiver desconectado (ex.: durante uma atualização). Padrão true.
   */
  clean?: boolean;
  /** Ajustes do mapeamento só para as mensagens MQTT. */
  fieldMap?: Partial<FieldMap>;
  /** Se o ID do dispositivo vier no tópico (ex.: devices/<id>/data), a posição dele (0 = primeiro nível). */
  deviceIdTopicLevel?: number;
  /**
   * Certificado do cliente guardado em arquivos no servidor (pasta MQTT_CERTS_DIR, montada só
   * leitura no container), para a chave privada não passar pelo painel. Nomes de arquivo, sem pasta.
   * Padrão: <provedor>.key, <provedor>.crt e <provedor>-ca.crt (os que existirem).
   */
  tlsFiles?: { key?: string; cert?: string; ca?: string };
}

/**
 * Base para provedores com API REST/JSON. Os adaptadores concretos só definem
 * código, nome e configurações padrão; tudo é ajustável por conexão.
 */
export abstract class HttpProviderAdapter implements ProviderAdapter {
  abstract readonly code: string;
  abstract readonly displayName: string;
  abstract readonly capabilities: ProviderCapabilities;
  abstract readonly defaultSettings: HttpProviderSettings;
  protected readonly logger = new Logger(this.constructor.name);

  protected settings(ctx: ProviderContext): HttpProviderSettings {
    const custom = ctx.settings as Partial<HttpProviderSettings>;
    return {
      ...this.defaultSettings,
      ...custom,
      fieldMap: { ...this.defaultSettings.fieldMap, ...(custom.fieldMap ?? {}) },
      metricAliases: { ...this.defaultSettings.metricAliases, ...(custom.metricAliases ?? {}) },
      deviceKindAliases: { ...this.defaultSettings.deviceKindAliases, ...(custom.deviceKindAliases ?? {}) },
    };
  }

  protected client(ctx: ProviderContext): AxiosInstance {
    const s = this.settings(ctx);
    const baseURL = ctx.credentials.baseUrl || s.baseUrl;
    if (!baseURL) throw new Error(`${this.displayName}: baseUrl não configurada`);
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = ctx.credentials.apiToken;
    if (token) {
      headers[s.authHeader ?? 'Authorization'] = s.authScheme ? `${s.authScheme} ${token}` : token;
    }
    return axios.create({ baseURL, headers, timeout: s.timeoutMs ?? 15000 });
  }

  async testConnection(ctx: ProviderContext): Promise<ConnectionTestReport> {
    const s = this.settings(ctx);
    if (!this.capabilities.pull || !s.devicesPath) {
      // Sem rota de consulta configurada não há o que chamar: não dizer que o provedor respondeu.
      return { checks: ['Nada foi testado pela API: esta conexão não tem rota de consulta configurada (dados chegam por Batch, MQTT ou webhook)'] };
    }
    const devices = await this.listDevices(ctx);
    return { checks: [`Provedor respondeu: ${devices.length} dispositivo(s)`] };
  }

  async listDevices(ctx: ProviderContext): Promise<NormalizedDevice[]> {
    const s = this.settings(ctx);
    if (!this.capabilities.pull || !s.devicesPath) return [];
    const { data } = await this.client(ctx).get(s.devicesPath);
    return mapDevices(data, s);
  }

  async fetchReadings(ctx: ProviderContext, since: Date | null): Promise<NormalizedReading[]> {
    const s = this.settings(ctx);
    if (!this.capabilities.pull || !s.readingsPath) return [];
    const until = new Date();
    const from = since ?? new Date(until.getTime() - (s.initialBackfillHours ?? 24) * 3600 * 1000);
    const { data } = await this.client(ctx).get(s.readingsPath, {
      params: { [s.sinceParam ?? 'from']: from.toISOString(), [s.untilParam ?? 'to']: until.toISOString() },
    });
    return mapReadings(data, s);
  }

  verifyWebhook(ctx: ProviderContext, req: WebhookRequest): boolean {
    const s = this.settings(ctx);
    const secret = ctx.connection.webhookSecret;
    if (s.webhookAuth === 'none') return true;
    if (!secret) {
      this.logger.warn(`Webhook sem segredo configurado na conexão ${ctx.connection.id}: rejeitado`);
      return false;
    }
    const header = req.headers[(s.webhookSignatureHeader ?? 'x-webhook-token').toLowerCase()];
    const provided = Array.isArray(header) ? header[0] : header;
    if (!provided) return false;
    const expected =
      s.webhookAuth === 'hmac-sha256'
        ? createHmac('sha256', secret).update(req.rawBody ?? Buffer.from(JSON.stringify(req.body))).digest('hex')
        : secret;
    const a = Buffer.from(provided.replace(/^sha256=/, ''));
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  parseMqttMessage(ctx: ProviderContext, topic: string, payload: Buffer): WebhookParseResult {
    const s = this.settings(ctx);
    const mqtt = s.mqtt;
    const fieldMap = { ...s.fieldMap, list: '', ...(mqtt?.fieldMap ?? {}) };
    let body: unknown;
    try {
      body = JSON.parse(payload.toString('utf8'));
    } catch {
      this.logger.warn(`Mensagem MQTT ignorada (não é JSON) no tópico ${topic}`);
      return { devices: [], readings: [] };
    }
    if (mqtt?.deviceIdTopicLevel !== undefined) {
      const fromTopic = topic.split('/')[mqtt.deviceIdTopicLevel];
      const inject = (rec: unknown) =>
        rec && typeof rec === 'object' && getPath(rec, fieldMap.deviceId) === undefined
          ? { ...(rec as object), [fieldMap.deviceId]: fromTopic }
          : rec;
      body = Array.isArray(body) ? body.map(inject) : inject(body);
    }
    return { devices: [], readings: mapReadings(body, { ...s, fieldMap }) };
  }

  parseWebhook(ctx: ProviderContext, req: WebhookRequest): WebhookParseResult {
    const s = this.settings(ctx);
    const readings = mapReadings(req.body, s);
    // Registros sem valor de medição são tratados como cadastro/atualização de dispositivo.
    const deviceRecords = toList(req.body, s.fieldMap.list).filter(
      (rec) => getPath(rec, s.fieldMap.value) === undefined && getPath(rec, s.fieldMap.deviceType) !== undefined,
    );
    const devices = mapDevices(deviceRecords, { ...s, fieldMap: { ...s.fieldMap, list: '' } });
    return { devices, readings };
  }
}

import { Injectable } from '@nestjs/common';
import { DeviceKind, Metrics } from '../../../common/enums.js';
import { BatchParseResult, ProviderContext, WebhookParseResult } from '../provider-adapter.interface.js';
import { parseGroupLinkBatch } from './grouplink/grouplink-batch.parser.js';
import { parseGroupLinkMqtt } from './grouplink/grouplink-mqtt.parser.js';
import { HttpProviderAdapter, HttpProviderSettings } from './http-provider.adapter.js';

/**
 * GroupLink (GL One Utilities). Formas de integração suportadas:
 *
 * 1. BATCH (recomendada pela GroupLink): a GroupLink grava periodicamente arquivos
 *    CSV ou Parquet num bucket seu (AWS S3, Azure Blob ou Google Cloud Storage) e o
 *    SigmaPi lê esses arquivos. Configure em `settings.batch` e as chaves em `credentials`.
 *    Docs: https://docs.grouplinkone.com/br/documents/batch-integration-create
 * 2. MQTT: o SigmaPi assina o broker informado em `settings.mqtt`
 *    (mqtts://mqtt.grouplinknetwork.com:8883, tópico message/<organização>, certificado do cliente).
 * 3. Webhook/API: mantidos para contas que tenham esse acesso.
 */
@Injectable()
export class GroupLinkAdapter extends HttpProviderAdapter {
  readonly code = 'grouplink';
  readonly displayName = 'GroupLink (GL One)';
  readonly capabilities = { pull: true, webhook: true, batch: true, mqtt: true };
  readonly defaultSettings: HttpProviderSettings = {
    baseUrl: process.env.GROUPLINK_BASE_URL,
    // Sem API REST configurada por padrão: a integração principal é Batch/MQTT.
    devicesPath: '',
    readingsPath: '',
    sinceParam: 'startDate',
    untilParam: 'endDate',
    initialBackfillHours: 24,
    authHeader: 'Authorization',
    authScheme: 'Bearer',
    webhookAuth: 'token',
    webhookSignatureHeader: 'x-grouplink-token',
    fieldMap: {
      list: 'data',
      deviceId: 'device_id',
      deviceName: 'device_name',
      deviceType: 'type',
      time: 'reading_date',
      metric: '',
      value: 'value',
      unit: 'unit',
      latitude: 'latitude',
      longitude: 'longitude',
      address: 'address',
    },
    metricAliases: {
      reading: Metrics.VOLUME,
      battery: Metrics.BATTERY,
      consumo: Metrics.VOLUME,
      vazao: Metrics.FLOW,
      nivel: Metrics.LEVEL_PERCENT,
      level: Metrics.LEVEL_PERCENT,
      rssi: Metrics.SIGNAL,
    },
    deviceKindAliases: {
      hidrometro: DeviceKind.METER,
      medidor: DeviceKind.METER,
      meter: DeviceKind.METER,
      reservatorio: DeviceKind.RESERVOIR,
      level_sensor: DeviceKind.RESERVOIR,
      gateway: DeviceKind.GATEWAY,
    },
  };

  parseBatchFile(ctx: ProviderContext, fileName: string, rows: Record<string, unknown>[]): BatchParseResult {
    const batch = this.settings(ctx).batch;
    return parseGroupLinkBatch(fileName, rows, {
      // A GroupLink grava todas as datas dos arquivos em UTC (documentação "Water Timeline Export").
      timezone: batch?.timezone || 'UTC',
      vertical: batch?.vertical ?? 'water_gas',
    });
  }

  /** Mensagens no formato da GroupLink (device_id + channels); outros formatos usam o mapeamento genérico. */
  parseMqttMessage(ctx: ProviderContext, topic: string, payload: Buffer): WebhookParseResult {
    let body: unknown;
    try {
      body = JSON.parse(payload.toString('utf8'));
    } catch {
      return super.parseMqttMessage(ctx, topic, payload);
    }
    const first = Array.isArray(body) ? body[0] : body;
    if (first && typeof first === 'object' && 'device_id' in first && 'channels' in first) {
      return parseGroupLinkMqtt(body, this.settings(ctx).batch?.timezone || 'UTC');
    }
    return super.parseMqttMessage(ctx, topic, payload);
  }
}

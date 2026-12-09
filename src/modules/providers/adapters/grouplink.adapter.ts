import { Injectable } from '@nestjs/common';
import { DeviceKind, Metrics } from '../../../common/enums.js';
import { HttpProviderAdapter, HttpProviderSettings } from './http-provider.adapter.js';

/**
 * GroupLink (plataforma Dataoris). Suporta os dois modos:
 * - webhook: a GroupLink envia as medições para POST /api/integrations/webhooks/:connectionId
 * - pull: o SigmaPi consulta a API periodicamente (cron PROVIDER_SYNC_CRON)
 *
 * ATENÇÃO: os caminhos e nomes de campos abaixo são um ponto de partida. Confirme com a
 * documentação da GroupLink (docs.grouplinknetwork.com, seção Dataoris) e ajuste em
 * `connection.settings` sem precisar alterar código.
 */
@Injectable()
export class GroupLinkAdapter extends HttpProviderAdapter {
  readonly code = 'grouplink';
  readonly displayName = 'GroupLink (Dataoris)';
  readonly capabilities = { pull: true, webhook: true };
  readonly defaultSettings: HttpProviderSettings = {
    baseUrl: process.env.GROUPLINK_BASE_URL,
    devicesPath: '/devices',
    readingsPath: '/measurements',
    sinceParam: 'startDate',
    untilParam: 'endDate',
    initialBackfillHours: 24,
    authHeader: 'Authorization',
    authScheme: 'Bearer',
    webhookAuth: 'token',
    webhookSignatureHeader: 'x-grouplink-token',
    fieldMap: {
      list: 'data',
      deviceId: 'deviceId',
      deviceName: 'name',
      deviceType: 'type',
      time: 'timestamp',
      metric: 'type',
      value: 'value',
      unit: 'unit',
      latitude: 'latitude',
      longitude: 'longitude',
      address: 'address',
    },
    metricAliases: {
      consumo: Metrics.VOLUME,
      volume: Metrics.VOLUME,
      leitura: Metrics.VOLUME,
      vazao: Metrics.FLOW,
      flow: Metrics.FLOW,
      nivel: Metrics.LEVEL_PERCENT,
      level: Metrics.LEVEL_PERCENT,
      nivel_cm: Metrics.LEVEL_CM,
      pressao: Metrics.PRESSURE,
      temperatura: Metrics.TEMPERATURE,
      bateria: Metrics.BATTERY,
      battery: Metrics.BATTERY,
      rssi: Metrics.SIGNAL,
    },
    deviceKindAliases: {
      hidrometro: DeviceKind.METER,
      medidor: DeviceKind.METER,
      meter: DeviceKind.METER,
      water_meter: DeviceKind.METER,
      reservatorio: DeviceKind.RESERVOIR,
      nivel: DeviceKind.RESERVOIR,
      level_sensor: DeviceKind.RESERVOIR,
      gateway: DeviceKind.GATEWAY,
    },
  };
}

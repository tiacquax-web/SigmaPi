import { Injectable } from '@nestjs/common';
import { DeviceKind, Metrics } from '../../../common/enums.js';
import { HttpProviderAdapter, HttpProviderSettings } from './http-provider.adapter.js';

/**
 * Metam. Esqueleto pronto: ajuste caminhos, autenticação e mapeamento de campos
 * assim que a documentação da API da Metam estiver disponível.
 */
@Injectable()
export class MetamAdapter extends HttpProviderAdapter {
  readonly code = 'metam';
  readonly displayName = 'Metam';
  readonly capabilities = { pull: true, webhook: true };
  readonly defaultSettings: HttpProviderSettings = {
    baseUrl: process.env.METAM_BASE_URL,
    devicesPath: '', // TODO: definir com a documentação da Metam
    readingsPath: '', // TODO: definir com a documentação da Metam
    authHeader: 'Authorization',
    authScheme: 'Bearer',
    webhookAuth: 'token',
    webhookSignatureHeader: 'x-webhook-token',
    fieldMap: {
      list: 'data',
      deviceId: 'deviceId',
      deviceName: 'name',
      deviceType: 'type',
      time: 'timestamp',
      metric: 'metric',
      value: 'value',
      unit: 'unit',
      latitude: 'latitude',
      longitude: 'longitude',
      address: 'address',
    },
    metricAliases: { volume: Metrics.VOLUME, level: Metrics.LEVEL_PERCENT, battery: Metrics.BATTERY },
    deviceKindAliases: { meter: DeviceKind.METER, reservoir: DeviceKind.RESERVOIR },
  };
}

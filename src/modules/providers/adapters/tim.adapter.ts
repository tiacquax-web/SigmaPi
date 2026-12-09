import { Injectable } from '@nestjs/common';
import { DeviceKind, Metrics } from '../../../common/enums.js';
import { HttpProviderAdapter, HttpProviderSettings } from './http-provider.adapter.js';

/**
 * TIM (IoT). Esqueleto pronto: ajuste caminhos, autenticação e mapeamento de campos
 * assim que a documentação da API da TIM estiver disponível.
 */
@Injectable()
export class TimAdapter extends HttpProviderAdapter {
  readonly code = 'tim';
  readonly displayName = 'TIM IoT';
  readonly capabilities = { pull: true, webhook: true };
  readonly defaultSettings: HttpProviderSettings = {
    baseUrl: process.env.TIM_BASE_URL,
    devicesPath: '', // TODO: definir com a documentação da TIM
    readingsPath: '', // TODO: definir com a documentação da TIM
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

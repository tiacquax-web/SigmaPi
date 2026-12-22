import { DeviceKind } from '../../../../common/enums.js';
import type { GenericConfig } from './generic-settings.js';

export type GenericSource = 'api' | 'webhook' | 'mqtt' | 'file' | 'sheet';

/**
 * Pontos de partida do conector. `documented` traz a documentação pública de onde saiu o formato;
 * nenhum deles foi testado com uma conta real, e a tela avisa isso.
 */
export interface GenericTemplate {
  code: string;
  name: string;
  description: string;
  sources: GenericSource[];
  documented?: string;
  config: Pick<GenericConfig, 'map' | 'webhook'>;
  mqttTopics?: string[];
  /** Mensagem de exemplo, para conferir o mapeamento sem equipamento. */
  sample?: unknown;
}

export const GENERIC_TEMPLATES: GenericTemplate[] = [
  {
    code: 'livre',
    name: 'Qualquer marca ou sistema',
    description: 'Você mostra um exemplo do dado e escolhe o que é cada campo.',
    sources: ['api', 'webhook', 'mqtt', 'file', 'sheet'],
    config: {},
  },
  {
    code: 'sigmapi',
    name: 'Formato padrão do SigmaPi',
    description: 'Para o fornecedor que pode programar o envio: é só seguir este formato.',
    sources: ['webhook', 'mqtt'],
    config: {
      webhook: { auth: 'header' },
      map: {
        list: 'leituras',
        deviceId: 'medidor',
        deviceName: 'nome',
        time: 'data_hora',
        values: [
          { path: 'volume_m3', metric: 'volume', unit: 'm3' },
          { path: 'energia_kwh', metric: 'energy', unit: 'kWh' },
          { path: 'nivel_percentual', metric: 'level_percent', unit: '%' },
          { path: 'vazao_m3h', metric: 'flow', unit: 'm3/h' },
          { path: 'bateria_percentual', metric: 'battery', unit: '%' },
        ],
        decimal: 'auto',
        timeFormat: 'auto',
      },
    },
    sample: { leituras: [{ medidor: 'A21L000001', data_hora: '2026-12-22T08:00:00-03:00', volume_m3: 1534.27, bateria_percentual: 92 }] },
  },
  {
    code: 'chirpstack',
    name: 'LoRaWAN: ChirpStack (v4)',
    description: 'Medidores LoRaWAN de várias marcas. O nome dos valores depende do decodificador cadastrado no ChirpStack.',
    sources: ['webhook', 'mqtt'],
    documented: 'https://www.chirpstack.io/docs/chirpstack/integrations/events.html',
    mqttTopics: ['application/+/device/+/event/up'],
    config: {
      webhook: { auth: 'header' },
      map: {
        list: '',
        deviceId: 'deviceInfo.devEui',
        deviceName: 'deviceInfo.deviceName',
        time: 'time',
        values: [{ path: 'object.volume', metric: 'volume', unit: 'm3' }, { path: 'rxInfo.0.rssi', metric: 'signal' }],
        deviceKind: DeviceKind.METER,
        decimal: 'auto',
        timeFormat: 'auto',
      },
    },
    sample: {
      time: '2026-12-22T11:00:00.775023242+00:00',
      deviceInfo: { deviceName: 'Hidrômetro 101', devEui: '0101010101010101' },
      object: { volume: 1534.27, battery: 92 },
      rxInfo: [{ rssi: -87, snr: 7.5 }],
    },
  },
  {
    code: 'ttn',
    name: 'LoRaWAN: The Things Stack (v3)',
    description: 'Medidores LoRaWAN de várias marcas. O nome dos valores depende do formatador cadastrado no The Things Stack.',
    sources: ['webhook', 'mqtt'],
    documented: 'https://www.thethingsindustries.com/docs/integrations/data-formats/',
    mqttTopics: ['v3/+/devices/+/up'],
    config: {
      webhook: { auth: 'header' },
      map: {
        list: '',
        deviceId: 'end_device_ids.device_id',
        time: 'received_at',
        values: [{ path: 'uplink_message.decoded_payload.volume', metric: 'volume', unit: 'm3' }, { path: 'uplink_message.rx_metadata.0.rssi', metric: 'signal' }],
        deviceKind: DeviceKind.METER,
        decimal: 'auto',
        timeFormat: 'auto',
      },
    },
    sample: {
      end_device_ids: { device_id: 'hidrometro-101', dev_eui: '0101010101010101' },
      received_at: '2026-12-22T11:00:00.775023242Z',
      uplink_message: { decoded_payload: { volume: 1534.27, battery: 92 }, rx_metadata: [{ rssi: -87, snr: 7.5 }] },
    },
  },
];

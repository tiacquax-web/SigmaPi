import { describe, expect, it } from 'vitest';
import { GroupLinkAdapter } from '../grouplink.adapter.js';
import { parseGroupLinkMqtt } from './grouplink-mqtt.parser.js';

// Mensagem sintética no formato da documentação "Exemplo de mensagem MQTT" da GroupLink.
const message = {
  device_id: '128433',
  last_seen: '2026-12-21T14:05:40Z',
  is_pre_activation: false,
  meta: { latitude: -22.9, longitude: -43.28, display_address: 'Rua Exemplo, 10', device_measurement_category: 'gas' },
  channels: [
    {
      channel: 1,
      unit: 'm³',
      last_reading: 203.87,
      read_at: '2026-12-21T14:05:00Z',
      name: '1/509',
      remote_id: 'ABC',
      alerts: ['LEAKAGE'],
      device_pulse_factor: 0.001,
    },
    { channel: 2, unit: 'm³', last_reading: '12,5', read_at: '2026-12-21T14:05:00', name: '1/510', alerts: [] },
  ],
  mqtt_extra: { serverTime: '2026-12-21T14:05:41Z' },
};

describe('parseGroupLinkMqtt', () => {
  it('lê a leitura de cada canal com o mesmo ID dos arquivos Batch', () => {
    const r = parseGroupLinkMqtt(message);
    expect(r.readings).toHaveLength(2);
    expect(r.readings[0]).toMatchObject({ externalDeviceId: '128433', metric: 'volume', value: 203.87, unit: 'm3' });
    expect(r.readings[0].time.toISOString()).toBe('2026-12-21T14:05:00.000Z');
    expect(r.readings[1]).toMatchObject({ externalDeviceId: '128433:2', value: 12.5 });
    expect(r.readings[1].time.toISOString()).toBe('2026-12-21T14:05:00.000Z');
    expect(r.devices[0]).toMatchObject({ externalId: '128433', name: '1/509', location: { address: 'Rua Exemplo, 10' } });
    expect(r.devices[0].metadata).toMatchObject({ activeAlerts: 'Vazamento', category: 'gas' });
  });

  it('usa last_seen quando o canal não tem read_at e ignora mensagens sem device_id', () => {
    const r = parseGroupLinkMqtt([{ device_id: 7, last_seen: '2026-12-21T10:00:00Z', channels: [{ last_reading: 1 }] }, { foo: 1 }]);
    expect(r.readings).toHaveLength(1);
    expect(r.readings[0].time.toISOString()).toBe('2026-12-21T10:00:00.000Z');
  });

  it('o adaptador reconhece o formato da GroupLink', () => {
    const adapter = new GroupLinkAdapter();
    const ctx = { connection: {} as never, credentials: {}, settings: {} };
    const r = adapter.parseMqttMessage(ctx, 'message/v2/suaconta', Buffer.from(JSON.stringify(message)));
    expect(r.readings.map((x) => x.externalDeviceId)).toEqual(['128433', '128433:2']);
  });
});

import { describe, expect, it } from 'vitest';
import { DeviceKind } from '../../../common/enums.js';
import { MapperSettings, mapDevices, mapReadings, parseTime } from './payload-mapper.js';

const settings: MapperSettings = {
  fieldMap: {
    list: 'data',
    deviceId: 'deviceId',
    deviceName: 'name',
    deviceType: 'type',
    time: 'timestamp',
    metric: 'type',
    value: 'value',
    unit: 'unit',
    latitude: 'lat',
    longitude: 'lng',
    address: 'address',
  },
  metricAliases: { consumo: 'volume', nivel: 'level_percent', bateria: 'battery' },
  deviceKindAliases: { hidrometro: DeviceKind.METER },
};

describe('payload-mapper', () => {
  it('mapeia leituras no formato longo com aliases de métrica', () => {
    const out = mapReadings(
      { data: [{ deviceId: 7, type: 'consumo', value: '12,5', timestamp: '2026-01-01T00:00:00Z', unit: 'm3' }] },
      settings,
    );
    expect(out).toEqual([
      expect.objectContaining({ externalDeviceId: '7', metric: 'volume', value: 12.5, unit: 'm3' }),
    ]);
  });

  it('mapeia leituras no formato largo (várias métricas no mesmo registro)', () => {
    const wide = { ...settings, fieldMap: { ...settings.fieldMap, metric: '' } };
    const out = mapReadings({ data: [{ deviceId: 'A', timestamp: 1767225600000, consumo: 3, bateria: 90 }] }, wide);
    expect(out.map((r) => r.metric).sort()).toEqual(['battery', 'volume']);
  });

  it('ignora registros sem dispositivo, sem data ou com valor inválido', () => {
    const out = mapReadings(
      {
        data: [
          { type: 'consumo', value: 1, timestamp: '2026-01-01T00:00:00Z' },
          { deviceId: 'x', type: 'consumo', value: 1 },
          { deviceId: 'x', type: 'consumo', value: 'abc', timestamp: '2026-01-01T00:00:00Z' },
        ],
      },
      settings,
    );
    expect(out).toHaveLength(0);
  });

  it('mapeia dispositivos com tipo e localização', () => {
    const [d] = mapDevices({ data: [{ deviceId: 'H1', name: 'Apto 1', type: 'Hidrometro', lat: -23.5, lng: -46.6 }] }, settings);
    expect(d.kind).toBe(DeviceKind.METER);
    expect(d.location).toEqual({ latitude: -23.5, longitude: -46.6, address: undefined });
  });

  it('interpreta epoch em segundos', () => {
    expect(parseTime(1767225600, 's')?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });
});

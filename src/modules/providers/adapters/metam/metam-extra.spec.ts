import { describe, expect, it } from 'vitest';
import { AlertSeverity, Metrics } from '../../../../common/enums.js';
import { wallClock } from '../metam.adapter.js';
import {
  ChannelMap,
  channelOf,
  channelsFromDetail,
  fillPath,
  mapAlertRules,
  mapAnalogConfig,
  mapEquipment,
  mapEvents,
  mapLocationAlerts,
  mapSupervisory,
} from './metam-extra.js';
import { MetamLocation } from './metam-mapper.js';
import { resolveMetamSettings } from './metam-settings.js';

const s = { ...resolveMetamSettings({}), timezone: 'America/Sao_Paulo' };
const loc: MetamLocation = { id: 72, name: 'Porto Mare', clientId: 20, clientName: 'Cliente', imei: 'RB56', lastReport: null, raw: {} };

// Formatos reais da Metam (valores trocados).
const analogConfig = [
  {
    id: 4405,
    description: 'Porto Mare 1',
    channel: 1,
    min_value: 0,
    max_value: 10,
    reverse: 0,
    signal_4a20: { id: 1, description: 'Nível' },
    unit: { id: 3, description: 'mca' },
    what_is_measured: { id: 2, name: { en: 'Water', pt: 'Agua' } },
    used_for_consumption: false,
    prefix: null,
    reservoir_height: 3,
    reservoir_capacity_in_liters: 180000,
  },
];

const reservoirWidget = (field: string, extra: Record<string, unknown> = {}) => ({
  id: 13821,
  description: 'Porto Mare 1 - Sensor - 1',
  widget_type: 'reservoir',
  widget_settings: {
    settings: {
      alert_value: 60,
      danger_value: 30,
      maximum_value: 3,
      overflow_value: 95,
      has_fire_reserve: false,
      alert_description: 'NIVEL BAIXO',
      danger_description: 'CUIDADO CRÍTICO',
      maximum_alert_value: 90,
      overflow_description: 'CUIDADO TRANSBORDO',
      status_by_percentage: true,
      maximum_alert_description: 'NIVEL ALTO',
      alert_without_communication: true,
      reservoir_capacity_in_liters: 180000,
      ...extra,
    },
    location_id: 72,
    delayed_communication_alert_in_minutes: 10,
    field,
  },
  equipment_on_alert: false,
  last_report: '16/12/2026 08:48:36',
  communicating_equipment: true,
  data: { percentage: 93, value: 2.78, unit: 'mca', status: 'maximum', reservoir_trend: 'neutral', daily_consumption: 18.6 },
});

const supervisory = {
  description: 'SUPERVISÓRIO - TESTE',
  widgets: [
    reservoirWidget('input4a20_1'),
    {
      id: 16288,
      widget_type: 'bar_chart',
      widget_settings: { settings: { calculation_type: 'consumption_by_level' }, location_id: 72, field: 'input4a20_1' },
      data: { unit: 'm³', chart_data: [{ datetime: '2026-12-16T00:00:00-03:00', value: 0 }, { datetime: '2026-12-16T07:00:00-03:00', value: 10.2 }] },
    },
    { ...reservoirWidget('input4a20_2'), id: 16289 },
  ],
};

describe('Metam: dados além do último envio', () => {
  it('monta rotas e datas no formato da Metam', () => {
    expect(fillPath('/equipment/{imei}/analogic-input', { imei: 'RB56' })).toBe('/equipment/RB56/analogic-input');
    expect(channelOf('input4a20_2')).toBe(2);
    expect(channelOf('pulse_1')).toBeNull();
    expect(wallClock(new Date('2026-12-16T03:00:00Z'), 'America/Sao_Paulo')).toBe('2026-12-16 00:00:00');
  });

  it('cadastro das entradas: canal, altura e capacidade do reservatório', () => {
    const channels: ChannelMap = new Map();
    const devices = mapAnalogConfig(analogConfig, 72, channels);
    expect(channels.get(72)?.get(1)).toEqual({ inputId: 4405, unit: 'mca', description: 'Porto Mare 1', capacityLiters: 180000, height: 3 });
    expect(devices[0]).toMatchObject({ externalId: 'loc-72-ai-4405', metadata: { inputConfig: { maxValue: 10, measures: 'Agua', reservoirHeight: 3 } } });
  });

  it('equipamento vai para o dispositivo do local', () => {
    const d = mapEquipment({ id: 1, manufacturer: { name: 'PPA' }, model: { name: 'PPA - IOT' }, has_relay: true, maintenance_period: false, timezone: 'America/Sao_Paulo' }, 72);
    expect(d).toMatchObject({ externalId: 'loc-72', metadata: { equipment: { manufacturer: 'PPA', model: 'PPA - IOT', hasRelay: true } } });
  });

  it('widget de reservatório vira reservatório com capacidade, altura, faixas e consumo por hora', () => {
    const channels: ChannelMap = new Map();
    mapAnalogConfig(analogConfig, 72, channels);
    const r = mapSupervisory(supervisory, 2112, channels, new Map([[72, loc]]), s, new Date('2026-12-16T12:00:00Z'));
    expect(r.pending).toBe(1); // canal 2 ainda desconhecido
    expect(r.widgetDevices.get(13821)).toBe('loc-72-ai-4405');
    expect(r.reservoirs).toHaveLength(1);
    const res = r.reservoirs[0];
    expect(res).toMatchObject({
      externalDeviceId: 'loc-72-ai-4405',
      name: 'Porto Mare 1',
      groupName: 'Porto Mare',
      capacityLiters: 180000,
      heightCm: 300,
      thresholds: { criticalPercent: 30, lowPercent: 60, highPercent: 90, overflowPercent: 95 },
      labels: { critical: 'CUIDADO CRÍTICO', overflow: 'CUIDADO TRANSBORDO' },
      create: true,
      sync: true,
    });
    expect(res.live).toMatchObject({ percentage: 93, status: 'high', trend: 'neutral', dailyConsumption: 18.6, consumptionUnit: 'm³', lastReport: '2026-12-16T11:48:36.000Z' });
    expect(res.live?.hourlyConsumption).toEqual([
      { time: '2026-12-16T03:00:00.000Z', value: 0 },
      { time: '2026-12-16T10:00:00.000Z', value: 10.2 },
    ]);
  });

  it('faixas na unidade do sensor viram % da altura', () => {
    const channels: ChannelMap = new Map();
    mapAnalogConfig(analogConfig, 72, channels);
    const sup = { widgets: [reservoirWidget('input4a20_1', { status_by_percentage: false, danger_value: 0.6, alert_value: 1.5, maximum_alert_value: 2.7, overflow_value: 2.85 })] };
    const r = mapSupervisory(sup, 1, channels, new Map(), s);
    expect(r.reservoirs[0].thresholds).toEqual({ criticalPercent: 20, lowPercent: 50, highPercent: 90, overflowPercent: 95 });
  });

  it('histórico: valores por canal (em cm) e relés', () => {
    const channels: ChannelMap = new Map();
    channelsFromDetail({ analogic_inputs: [{ id: 4405, channel: 1, unit: 'mca', description: 'Porto Mare 1' }] }, 72, channels);
    const readings = mapEvents(
      { events: [{ timestamp_dispositivo: '1797343613', data_hora_dispositivo: '2026-12-15 11:06:53', rele: ['1', '0'], 'Porto Mare 1 (1)': 2.74, 'Sem cadastro (9)': 1 }] },
      72,
      channels,
      s,
    );
    expect(readings).toEqual([
      { externalDeviceId: 'loc-72-ai-4405', time: new Date('2026-12-15T14:06:53.000Z'), metric: Metrics.LEVEL_CM, value: 274, unit: 'cm' },
      { externalDeviceId: 'loc-72', time: new Date('2026-12-15T14:06:53.000Z'), metric: 'relay_1', value: 1, unit: null },
      { externalDeviceId: 'loc-72', time: new Date('2026-12-15T14:06:53.000Z'), metric: 'relay_2', value: 0, unit: null },
    ]);
  });

  it('regras de alerta agrupadas pelo local (IMEI)', () => {
    const r = mapAlertRules(
      { next_page: null, data: [{ id: 12330, description: 'CUIDADO TRANSBORDO', severity: 'critical', equipment_imei: 'RB56', widget_id: 13821, reservoir_alert_type: 'overflow', active: true }, { id: 1, equipment_imei: 'OUTRO' }] },
      [loc],
    );
    expect(r.byLocation.get(72)).toEqual([{ id: 12330, description: 'CUIDADO TRANSBORDO', severity: 'critical', imei: 'RB56', widgetId: 13821, reservoirType: 'overflow', active: true }]);
  });

  it('alertas do local: vão para o sensor da regra e os normalizados encerram', () => {
    const payload = {
      received_alerts: [
        { id: 12330, description: 'CUIDADO TRANSBORDO', severity: 'critical', last_status: 'normalized', date: '2026-12-16T01:58:23', normalized_at: '2026-12-16T07:42:54', alert_uuid: 'u1' },
        { id: 9632, description: 'alerta sem comunicação', severity: 'critical', last_status: 'new', date: '2026-12-16T08:00:00', alert_uuid: 'u2' },
        { id: 9632, description: 'antigo', severity: 'critical', last_status: 'normalized', date: '2026-12-01T08:00:00', normalized_at: '2026-12-01T09:00:00', alert_uuid: 'u0' },
      ],
    };
    const alarms = mapLocationAlerts(payload, loc, new Map([[12330, 13821], [9632, null]]), new Map([[13821, 'loc-72-ai-4405']]), s, new Date('2026-12-16T00:00:00Z'));
    expect(alarms).toHaveLength(2);
    expect(alarms[0]).toMatchObject({ externalDeviceId: 'loc-72-ai-4405', code: 'metam_u1', resolved: true, severity: AlertSeverity.CRITICAL, message: 'CUIDADO TRANSBORDO (Porto Mare)' });
    expect(alarms[0].time.toISOString()).toBe('2026-12-16T04:58:23.000Z');
    expect(alarms[1]).toMatchObject({ externalDeviceId: 'loc-72', code: 'metam_u2', resolved: false });
  });
});

import { DeviceKind, Metrics } from '../../../../common/enums.js';
import { parseFlexibleDate } from '../../../../common/utils/dates.js';
import { NormalizedDevice, NormalizedReading, WebhookParseResult } from '../../provider-adapter.interface.js';
import { externalIdOf, GROUPLINK_ALARMS, normalizeUnit, num, str } from './grouplink-batch.parser.js';

/**
 * Mensagens MQTT da GroupLink ("Integração de dados cru via MQTT", broker
 * mqtt.grouplinknetwork.com:8883, tópico message/<organização>). Cada mensagem é um
 * dispositivo com a lista `channels`, e cada canal traz a leitura acumulada:
 *
 *   { device_id, last_seen, meta: { latitude, longitude, display_address, device_measurement_category },
 *     channels: [{ channel, unit: "m³", last_reading, read_at, name, remote_id, alerts: ["LEAKAGE"],
 *                  device_pulse_factor, raw_offset, device_offset, activated_at }] }
 *
 * O ID do dispositivo é o mesmo dos arquivos Batch, então as leituras caem no mesmo
 * medidor, venham do Batch ou do MQTT. Datas sem fuso são tratadas como UTC, igual ao Batch.
 */
export function parseGroupLinkMqtt(body: unknown, tz = 'UTC'): WebhookParseResult {
  const devices: NormalizedDevice[] = [];
  const readings: NormalizedReading[] = [];
  const messages = Array.isArray(body) ? body : [body];
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue;
    const m = msg as Record<string, unknown>;
    const deviceId = str(m.device_id);
    if (!deviceId) continue;
    const meta = (m.meta && typeof m.meta === 'object' ? m.meta : {}) as Record<string, unknown>;
    const channels = Array.isArray(m.channels) ? (m.channels as Record<string, unknown>[]) : [];
    const lastSeen = parseFlexibleDate(m.last_seen, tz);
    const location = {
      latitude: num(meta.latitude) ?? undefined,
      longitude: num(meta.longitude) ?? undefined,
      address: str(meta.display_address),
    };

    if (!channels.length) {
      devices.push({ externalId: deviceId, kind: DeviceKind.METER, location, metadata: { lastSeen: lastSeen?.toISOString() } });
      continue;
    }
    for (const ch of channels) {
      if (!ch || typeof ch !== 'object') continue;
      const externalId = externalIdOf(deviceId, ch.channel);
      const time = parseFlexibleDate(ch.read_at, tz) ?? lastSeen;
      const value = num(ch.last_reading);
      if (time && value !== null) {
        readings.push({
          externalDeviceId: externalId,
          time,
          metric: Metrics.VOLUME,
          value,
          unit: normalizeUnit(str(ch.unit)) ?? 'm3',
          raw: { ...ch, source: 'mqtt' },
        });
      }
      const alerts = Array.isArray(ch.alerts) ? ch.alerts.map((a) => String(a)) : [];
      devices.push({
        externalId,
        name: str(ch.name),
        kind: DeviceKind.METER,
        location,
        metadata: {
          remoteId: ch.remote_id,
          channel: ch.channel,
          category: meta.device_measurement_category,
          pulseFactor: num(ch.device_pulse_factor),
          activeAlerts: alerts.map((a) => GROUPLINK_ALARMS[a] ?? a).join(', ') || undefined,
        },
      });
    }
  }
  return { devices, readings };
}

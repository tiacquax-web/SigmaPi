import { Injectable } from '@nestjs/common';
import { AlertsService } from '../alerts/alerts.service.js';
import { DevicesService } from '../devices/devices.service.js';
import { NormalizedAlarm } from './provider-adapter.interface.js';

/** Abre alertas a partir dos alarmes enviados pelos provedores (Batch, API...). */
@Injectable()
export class ProviderAlarmsService {
  constructor(
    private readonly devices: DevicesService,
    private readonly alerts: AlertsService,
  ) {}

  async ingest(connectionId: string, alarms: NormalizedAlarm[], opts: { oncePerOccurrence?: boolean } = {}): Promise<number> {
    if (!alarms.length) return 0;
    const map = await this.devices.resolveExternalIds(connectionId, alarms.map((a) => a.externalDeviceId));
    let opened = 0;
    for (const a of alarms) {
      const device = map.get(a.externalDeviceId);
      if (!device) continue;
      // Já normalizado no provedor: só encerra o que estiver aberto (não abre alerta velho).
      if (a.resolved) {
        await this.alerts.resolveFromProvider(a.code);
        continue;
      }
      const alert = await this.alerts.openFromProvider({
        deviceId: device.id,
        code: a.code,
        severity: a.severity,
        message: a.message,
        at: a.time,
        oncePerOccurrence: opts.oncePerOccurrence,
      });
      if (alert) opened++;
    }
    return opened;
  }
}

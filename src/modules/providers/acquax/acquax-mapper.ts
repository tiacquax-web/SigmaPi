/**
 * Conversões do SigmaPi para a API de telemetria do AcquaX Control (sistema da Acquax que recebe
 * os dados do SigmaPi). Funções puras, sem banco, para testar com facilidade.
 */

export const ACQUAX_DEFAULT_BASE_URL = 'https://www.acquaxcontrol.com.br/api/v1';
/** Limite da API do AcquaX por requisição. */
export const ACQUAX_MAX_ITEMS = 1000;

/** Data e hora em ISO 8601 no horário de Brasília (-03:00, sem horário de verão desde 2019). */
export function toBrasiliaIso(d: Date): string {
  return new Date(d.getTime() - 3 * 3600_000).toISOString().replace(/\.\d{3}Z$/, '-03:00');
}

export interface AcquaxReservoirReading {
  reservoirName?: string;
  reservoirId?: string;
  level: number;
  readAt: string;
  temperature?: number;
  batteryVoltage?: number;
  signalQuality?: number;
  signalStrength?: number;
  deviceName?: string;
}

export interface ReservoirForExport {
  id: string;
  name: string;
  deviceId: string;
  deviceName?: string | null;
  heightCm: number | null;
  settings: { sensorOffsetCm?: number | null; acquaxName?: string | null; acquaxId?: string | null } | null;
}

export interface ReadingRow {
  deviceId: string;
  time: Date;
  metric: string;
  value: number;
  unit: string | null;
}

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * Agrupa as leituras de cada sensor pelo horário e monta um envio por horário com o nível em
 * metros. O nível vem do level_cm (mais o deslocamento do sensor) ou, se o sensor só manda %,
 * do % vezes a altura do reservatório. Temperatura, bateria e sinal vão junto quando chegam no
 * mesmo horário. Horários sem nível não são enviados.
 */
export function buildReservoirReadings(reservoirs: ReservoirForExport[], rows: ReadingRow[]): AcquaxReservoirReading[] {
  const byDevice = new Map(reservoirs.map((r) => [r.deviceId, r]));
  const groups = new Map<string, { r: ReservoirForExport; time: Date; m: Map<string, ReadingRow> }>();
  for (const row of rows) {
    const r = byDevice.get(row.deviceId);
    if (!r || !Number.isFinite(row.value)) continue;
    const key = `${row.deviceId}|${row.time.getTime()}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { r, time: row.time, m: new Map() }));
    g.m.set(row.metric, row);
  }
  const out: AcquaxReservoirReading[] = [];
  for (const { r, time, m } of groups.values()) {
    const offset = Number(r.settings?.sensorOffsetCm ?? 0) || 0;
    const cm = m.get('level_cm');
    const pct = m.get('level_percent');
    let level: number | null = null;
    if (cm) level = (cm.value + offset) / 100;
    else if (pct && r.heightCm && r.heightCm > 0) level = (Math.max(0, Math.min(100, pct.value)) / 100) * (r.heightCm / 100);
    if (level === null) continue;
    const item: AcquaxReservoirReading = {
      ...(r.settings?.acquaxId ? { reservoirId: String(r.settings.acquaxId) } : { reservoirName: (r.settings?.acquaxName || r.name).trim() }),
      level: round(Math.max(0, level)),
      readAt: toBrasiliaIso(time),
    };
    const temp = m.get('temperature');
    if (temp) item.temperature = round(temp.value, 2);
    const bat = m.get('battery');
    // O AcquaX pede tensão: bateria em % não vai.
    if (bat && /^v(olts?)?$/i.test((bat.unit ?? '').trim())) item.batteryVoltage = round(bat.value, 3);
    const sig = m.get('signal');
    if (sig) {
      if (/dbm/i.test(sig.unit ?? '')) item.signalStrength = round(sig.value, 1);
      else item.signalQuality = round(sig.value, 1);
    }
    if (r.deviceName) item.deviceName = r.deviceName;
    out.push(item);
  }
  return out.sort((a, b) => a.readAt.localeCompare(b.readAt));
}

export function chunk<T>(list: T[], size = ACQUAX_MAX_ITEMS): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export interface AcquaxMeterReading {
  serialNumber: string;
  /** Totalizador em m³ (leitura acumulada, não consumo). */
  reading: number;
  readAt: string;
  alerts?: string[];
}

export interface MeterForExport {
  deviceId: string;
  serialNumber: string;
  multiplier: number;
  /** Medidor já retirado numa troca: só valem as leituras até este instante. */
  until?: Date;
}

/**
 * Uma leitura por medidor e por hora (a última de cada hora) do totalizador `volume`, já com o
 * multiplicador do medidor, para o AcquaX ter a curva sem receber cada pulso.
 */
export function buildMeterReadings(meters: MeterForExport[], rows: ReadingRow[]): AcquaxMeterReading[] {
  const byDevice = new Map(meters.map((m) => [m.deviceId, m]));
  const last = new Map<string, { m: MeterForExport; row: ReadingRow }>();
  for (const row of rows) {
    const m = byDevice.get(row.deviceId);
    if (!m || row.metric !== 'volume' || !Number.isFinite(row.value) || (m.until && row.time > m.until)) continue;
    const key = `${row.deviceId}|${Math.floor(row.time.getTime() / 3600_000)}`;
    const prev = last.get(key);
    if (!prev || row.time > prev.row.time) last.set(key, { m, row });
  }
  return [...last.values()]
    .map(({ m, row }) => ({ serialNumber: m.serialNumber, reading: round(row.value * (m.multiplier || 1)), readAt: toBrasiliaIso(row.time) }))
    .sort((a, b) => a.readAt.localeCompare(b.readAt) || a.serialNumber.localeCompare(b.serialNumber));
}

/** Converte um alerta do SigmaPi no código de alarme que o AcquaX entende. */
export function acquaxAlertCode(alert: { code: string | null; message: string; ruleMetric?: string | null; ruleCondition?: string | null }): string {
  const text = `${alert.code ?? ''} ${alert.message}`.toLowerCase();
  if (/revers|refluxo|backflow/.test(text)) return 'REVERSE_FLOW';
  if (/vazament|leak/.test(text)) return 'LEAK';
  if (/fraud|magn|tamper|viola/.test(text)) return 'TAMPER';
  if (/bateria|battery/.test(text)) return 'LOW_BATTERY';
  if (alert.ruleCondition === 'no_data') return 'NO_DATA';
  if (alert.ruleMetric === 'pattern_score') return 'ABNORMAL_CONSUMPTION';
  if (alert.ruleMetric === 'consumption_today') return 'HIGH_CONSUMPTION';
  if (alert.code) return alert.code.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 50) || 'ALERT';
  return 'ALERT';
}

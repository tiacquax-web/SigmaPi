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

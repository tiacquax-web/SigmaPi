import type { DataSource, EntityManager } from 'typeorm';
import { Metrics, MeterUtility } from '../../common/enums.js';

/**
 * Totalizador contínuo de um medidor, mesmo com trocas de aparelho.
 *
 * As consultas de consumo identificam o medidor pelo dispositivo ATUAL. Quando houve troca, a
 * série dele é montada em trechos: as leituras do dispositivo antigo até a troca, deslocadas
 * para terminar onde o medidor novo começa, e as do novo depois da troca. No instante da troca
 * entra um ponto com a leitura de instalação, para não perder o consumo entre a última leitura
 * recebida e a retirada. Assim, diferença entre dois instantes = consumo, sem saber da troca.
 */
export interface SwapRow {
  meterId: string;
  replacedAt: Date;
  oldDeviceId: string | null;
  oldMultiplier: number;
  newMultiplier: number;
  /** Leitura do visor na retirada (já resolvida). Nula: medidor antigo sem nenhuma leitura. */
  oldFinalReading: number | null;
  newInitialReading: number;
}

export interface CurrentMeter {
  meterId: string;
  deviceId: string;
  multiplier: number;
}

/** Trecho da série: valor contínuo = bruto × scale + shift (na escala bruta do medidor atual). */
export interface SeriesSegment {
  /** Dispositivo atual do medidor: identifica a série inteira. */
  device: string;
  /** Dispositivo que gravou as leituras deste trecho. */
  source: string | null;
  since: string | null;
  until: string | null;
  scale: number;
  shift: number;
  /** Multiplicador da época: bruto × k = visor. */
  k: number;
  /** Ponto no instante da troca que abre o trecho: valor contínuo e visor do medidor instalado. */
  mark_at: string | null;
  mark: number | null;
  mark_dial: number | null;
}

/** Métrica do totalizador conforme o tipo do medidor. */
export const totalizerMetric = (utility: string) => (utility === MeterUtility.ENERGY ? Metrics.ENERGY : Metrics.VOLUME);

const plain = (device: string, k = 1): SeriesSegment => ({ device, source: device, since: null, until: null, scale: 1, shift: 0, k, mark_at: null, mark: null, mark_dial: null });

/**
 * Trechos da série de cada dispositivo. `swaps` inclui as trocas dos medidores pedidos e as que
 * tiraram de outro medidor um dispositivo usado aqui (as leituras de antes são do outro medidor).
 */
export function buildSegments(deviceIds: string[], meters: CurrentMeter[], swaps: SwapRow[]): SeriesSegment[] {
  const meterByDevice = new Map(meters.map((m) => [m.deviceId, m]));
  const out: SeriesSegment[] = [];
  for (const device of new Set(deviceIds)) {
    const meter = meterByDevice.get(device);
    if (!meter) {
      out.push(plain(device));
      continue;
    }
    const kNow = meter.multiplier || 1;
    /** Quando o dispositivo saiu de outro medidor pela última vez antes de `before`. */
    const freedAt = (source: string | null, before: Date | null) =>
      swaps
        .filter((s) => source && s.oldDeviceId === source && s.meterId !== meter.meterId && (!before || s.replacedAt < before))
        .reduce<Date | null>((max, s) => (!max || s.replacedAt > max ? s.replacedAt : max), null);

    const mine = swaps.filter((s) => s.meterId === meter.meterId).sort((a, b) => a.replacedAt.getTime() - b.replacedAt.getTime());
    let shiftDial = 0;
    let source: string | null = device;
    let k = kNow;
    let until: Date | null = null;
    for (let i = mine.length; i >= 0; i--) {
      const start = i > 0 ? mine[i - 1] : null;
      const freed = freedAt(source, until);
      const since = start && (!freed || start.replacedAt > freed) ? start.replacedAt : freed;
      out.push({
        device,
        source,
        since: since?.toISOString() ?? null,
        until: until?.toISOString() ?? null,
        scale: k / kNow,
        shift: shiftDial / kNow,
        k,
        mark_at: start?.replacedAt.toISOString() ?? null,
        mark: start ? (start.newInitialReading + shiftDial) / kNow : null,
        mark_dial: start ? start.newInitialReading : null,
      });
      if (!start) break;
      shiftDial += start.newInitialReading - (start.oldFinalReading ?? start.newInitialReading);
      source = start.oldDeviceId;
      k = start.oldMultiplier || 1;
      until = start.replacedAt;
    }
  }
  return out;
}

type Db = Pick<DataSource | EntityManager, 'query'>;

const SWAP_COLUMNS = `
  s.id, s.meter_id, s.replaced_at, s.old_device_id, s.new_device_id, s.old_code, s.new_code,
  s.old_multiplier, s.new_multiplier, s.new_initial_reading, s.reason, s.created_by, s.created_at,
  coalesce(s.old_final_reading, last.value * s.old_multiplier) AS old_final_reading,
  s.old_final_reading IS NOT NULL AS old_final_informed`;

/** Sem leitura de retirada informada, vale a última que o medidor antigo enviou enquanto estava instalado. */
const SWAP_LAST_READING = `
  LEFT JOIN LATERAL (
    SELECT r.value FROM readings r
     WHERE s.old_final_reading IS NULL AND r.device_id = s.old_device_id
       AND r.metric = CASE WHEN m.utility = '${MeterUtility.ENERGY}' THEN '${Metrics.ENERGY}' ELSE '${Metrics.VOLUME}' END
       AND r.time < s.replaced_at
       AND r.time > coalesce((SELECT max(p.replaced_at) FROM meter_replacements p
                               WHERE (p.meter_id = s.meter_id OR p.old_device_id = s.old_device_id) AND p.replaced_at < s.replaced_at), '-infinity')
     ORDER BY r.time DESC LIMIT 1) last ON true`;

export interface ReplacementView {
  id: string;
  meterId: string;
  replacedAt: Date;
  oldDeviceId: string | null;
  newDeviceId: string | null;
  oldCode: string;
  newCode: string;
  oldMultiplier: number;
  newMultiplier: number;
  oldFinalReading: number | null;
  /** false: a leitura de retirada é a última recebida, não uma informada na troca. */
  oldFinalInformed: boolean;
  newInitialReading: number;
  reason: string | null;
  createdBy: string | null;
  createdAt: Date;
}

const toView = (r: Record<string, any>): ReplacementView => ({
  id: r.id,
  meterId: r.meter_id,
  replacedAt: new Date(r.replaced_at),
  oldDeviceId: r.old_device_id,
  newDeviceId: r.new_device_id,
  oldCode: r.old_code,
  newCode: r.new_code,
  oldMultiplier: Number(r.old_multiplier),
  newMultiplier: Number(r.new_multiplier),
  oldFinalReading: r.old_final_reading === null ? null : Number(r.old_final_reading),
  oldFinalInformed: r.old_final_informed,
  newInitialReading: Number(r.new_initial_reading),
  reason: r.reason,
  createdBy: r.created_by,
  createdAt: new Date(r.created_at),
});

/** Trocas dos medidores (da mais antiga para a mais nova), com a leitura de retirada resolvida. */
export async function loadReplacements(db: Db, meterIds: string[]): Promise<ReplacementView[]> {
  if (!meterIds.length) return [];
  const rows: Record<string, any>[] = await db.query(
    `SELECT ${SWAP_COLUMNS} FROM meter_replacements s JOIN meters m ON m.id = s.meter_id ${SWAP_LAST_READING}
      WHERE s.meter_id = ANY($1::uuid[]) ORDER BY s.replaced_at`,
    [meterIds],
  );
  return rows.map(toView);
}

/** Trechos da série dos dispositivos para uma métrica. Só o totalizador do medidor é emendado. */
export async function loadSegments(db: Db, deviceIds: string[], metric: string): Promise<SeriesSegment[]> {
  const meters: Record<string, any>[] = await db.query(`SELECT id, device_id, multiplier, utility FROM meters WHERE device_id = ANY($1::uuid[])`, [deviceIds]);
  const current: CurrentMeter[] = meters
    .filter((m) => totalizerMetric(m.utility) === metric)
    .map((m) => ({ meterId: m.id, deviceId: m.device_id, multiplier: Number(m.multiplier) }));
  if (!current.length) return buildSegments(deviceIds, [], []);
  const rows: Record<string, any>[] = await db.query(
    `WITH mine AS (SELECT * FROM meter_replacements WHERE meter_id = ANY($1::uuid[]))
     SELECT ${SWAP_COLUMNS} FROM meter_replacements s JOIN meters m ON m.id = s.meter_id ${SWAP_LAST_READING}
      WHERE s.meter_id = ANY($1::uuid[]) OR s.old_device_id = ANY($2::uuid[]) OR s.old_device_id IN (SELECT old_device_id FROM mine)`,
    [current.map((m) => m.meterId), deviceIds],
  );
  return buildSegments(deviceIds, current, rows.map(toView));
}

/**
 * Leituras contínuas como subconsulta com as colunas (device_id, time, value, dial): `value` é o
 * totalizador emendado (bruto do medidor atual) e `dial` o que o visor da época mostrava.
 * `segments` é o parâmetro com os trechos em JSON; `time` monta o filtro de tempo da coluna dada.
 */
export function seriesSql(p: { segments: string; metric: string; time: (col: string) => string }): string {
  const seg = `jsonb_to_recordset(${p.segments}::jsonb) AS s(device uuid, source uuid, since timestamptz, until timestamptz,
                 scale float8, shift float8, k float8, mark_at timestamptz, mark float8, mark_dial float8)`;
  return `(SELECT s.device AS device_id, r.time, r.value * s.scale + s.shift AS value, r.value * s.k AS dial
             FROM ${seg} JOIN readings r ON r.device_id = s.source
            WHERE r.device_id IN (SELECT id FROM devices) AND r.metric = ${p.metric} AND ${p.time('r.time')}
              AND (s.since IS NULL OR r.time > s.since) AND (s.until IS NULL OR r.time < s.until)
           UNION ALL
           SELECT s.device, s.mark_at, s.mark, s.mark_dial FROM ${seg}
            WHERE s.mark_at IS NOT NULL AND ${p.time('s.mark_at')})`;
}

/** Trecho da série em que cai um instante (para gravar uma leitura no aparelho da época). */
export function segmentAt(segments: SeriesSegment[], device: string, at: Date): SeriesSegment | undefined {
  const t = at.getTime();
  return segments.find((s) => s.device === device && (!s.since || t > Date.parse(s.since)) && (!s.until || t < Date.parse(s.until)));
}

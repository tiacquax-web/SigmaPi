import { Metrics } from '../../common/enums.js';
import type { Reservoir } from './entities/reservoir.entity.js';

/**
 * Nível dos reservatórios em % direto do banco, venha o sensor em % (GroupLink) ou em cm/mca
 * (Metam). Para quem só manda cm, converte com a altura do reservatório e o deslocamento do
 * sensor, igual a ReservoirsService.computeState. Se o dispositivo tem leituras em %, só elas valem.
 *
 * Devolve uma subconsulta com as colunas (device_id, time, value) para usar em FROM/WITH.
 * `p` são os placeholders já usados na consulta: ids (uuid[]), heights (float8[]),
 * offsets (float8[]) — preencha com `levelParams` — e `time`, a condição sobre `r.time`.
 */
export function levelPercentSql(p: { ids: string; heights: string; offsets: string; time: string }): string {
  return `(
    SELECT r.device_id, r.time,
           CASE WHEN r.metric = '${Metrics.LEVEL_PERCENT}' THEN r.value
                ELSE least(100, greatest(0, (r.value + f.off) / f.h * 100)) END AS value
      FROM readings r
      JOIN unnest(${p.ids}::uuid[], ${p.heights}::float8[], ${p.offsets}::float8[]) AS f(device_id, h, off)
        ON f.device_id = r.device_id
     WHERE r.device_id IN (SELECT id FROM devices) AND r.device_id = ANY(${p.ids}::uuid[]) AND ${p.time}
       AND (r.metric = '${Metrics.LEVEL_PERCENT}'
            OR (r.metric = '${Metrics.LEVEL_CM}' AND f.h > 0
                AND NOT EXISTS (SELECT 1 FROM readings x WHERE x.device_id = r.device_id AND x.metric = '${Metrics.LEVEL_PERCENT}')))
  )`;
}

/** Parâmetros de `levelPercentSql`, na ordem ids, heights, offsets. */
export function levelParams(list: Pick<Reservoir, 'deviceId' | 'heightCm' | 'settings'>[]): [string[], (number | null)[], number[]] {
  const withDevice = list.filter((r) => r.deviceId);
  return [
    withDevice.map((r) => r.deviceId!),
    withDevice.map((r) => (r.heightCm && r.heightCm > 0 ? r.heightCm : null)),
    withDevice.map((r) => Number(r.settings?.sensorOffsetCm ?? 0) || 0),
  ];
}

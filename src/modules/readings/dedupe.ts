import { Metrics } from '../../common/enums.js';

/**
 * A mesma leitura pode chegar por dois caminhos (MQTT e Batch) com o horário escrito de formas
 * diferentes, por exemplo com e sem os milésimos. A chave (horário, dispositivo, métrica) não
 * pega isso, então a segunda é descartada quando o valor é igual, na mesma hora e a menos de 1 minuto.
 * Só vale para o totalizador e a bateria, em que repetir o valor não acrescenta nada.
 */
export const DUPLICATE_MS = 60_000;
/** Só compara com o que é recente; arquivo antigo reimportado já cai na chave da tabela. */
export const DEDUPE_WINDOW_MS = 7 * 86_400_000;

const HOUR = 3_600_000;
const METRICS = new Set<string>([Metrics.VOLUME, Metrics.ENERGY, Metrics.BATTERY]);

export interface DedupeRow {
  time: Date;
  deviceId: string;
  metric: string;
  value: number;
}

export const canDedupe = (r: DedupeRow, now = Date.now()) => METRICS.has(r.metric) && r.time.getTime() > now - DEDUPE_WINDOW_MS;

/** Repetidas dentro do mesmo lote: fica a primeira. Horário idêntico fica para a chave da tabela. */
export function dedupeBatch<T extends DedupeRow>(rows: T[]): T[] {
  const kept = new Map<string, number[]>();
  return rows.filter((r) => {
    if (!canDedupe(r)) return true;
    const t = r.time.getTime();
    const key = `${r.deviceId}|${r.metric}|${r.value}|${Math.floor(t / HOUR)}`;
    const times = kept.get(key);
    if (!times) kept.set(key, [t]);
    else if (times.some((x) => x !== t && Math.abs(x - t) < DUPLICATE_MS)) return false;
    else times.push(t);
    return true;
  });
}

/** Posições (a partir de 1) das leituras que já estão gravadas. $1 a $4 em colunas; $5 e $6 limitam as partições. */
export const storedDuplicatesSql = `
  SELECT x.i::int AS i
    FROM unnest($1::timestamptz[], $2::uuid[], $3::text[], $4::float8[]) WITH ORDINALITY AS x(t, d, m, v, i)
   WHERE EXISTS (SELECT 1 FROM readings r
                  WHERE r.device_id = x.d AND r.metric = x.m AND r.value = x.v AND r.time <> x.t
                    AND r.time > $5 AND r.time < $6
                    AND r.time > x.t - interval '${DUPLICATE_MS / 1000} seconds' AND r.time < x.t + interval '${DUPLICATE_MS / 1000} seconds'
                    AND date_trunc('hour', r.time) = date_trunc('hour', x.t))`;

/**
 * Com MQTT e Batch na mesma conexão, o arquivo (Batch) é o histórico oficial e o MQTT serve para
 * alarme e tempo real. Quando o arquivo traz uma leitura que o MQTT já tinha gravado, ela não entra
 * de novo: passa a valer como do arquivo (troca a mensagem original), e assim não é descartada quando
 * o detalhe do MQTT sai (ver storage/thinning.ts).
 * Só no que ainda não foi compactado; mais antigo que isso, a leitura segue marcada como MQTT.
 */
export const ADOPT_WINDOW_MS = 60 * HOUR;

export const canAdopt = (r: { time: Date; metric: string }, now = Date.now()) =>
  (r.metric === Metrics.VOLUME || r.metric === Metrics.ENERGY) && r.time.getTime() > now - ADOPT_WINDOW_MS;

/** Posições (a partir de 1) das leituras do arquivo já gravadas pelo MQTT. $1 a $4 e $7 em colunas; $5 a conexão; $6 limita as partições. */
export const adoptFromMqttSql = `
  WITH u AS (
    UPDATE readings r SET raw = x.raw
      FROM unnest($1::timestamptz[], $2::text[], $3::text[], $4::float8[], $7::jsonb[]) WITH ORDINALITY AS x(t, e, m, v, raw, i)
      JOIN devices d ON d.connection_id = $5 AND d.external_id = x.e
     WHERE r.device_id = d.id AND r.metric = x.m AND r.raw->>'source' = 'mqtt' AND r.time > $6
       AND (r.time = x.t
            OR (r.value = x.v AND r.time > x.t - interval '${DUPLICATE_MS / 1000} seconds' AND r.time < x.t + interval '${DUPLICATE_MS / 1000} seconds'
                AND date_trunc('hour', r.time) = date_trunc('hour', x.t)))
    RETURNING x.i)
  SELECT DISTINCT i::int AS i FROM u`;

import { Metrics } from '../../common/enums.js';

/**
 * Menor prazo aceito. O padrão de consumo olha 56 dias, mas usa só a última leitura de cada hora, que
 * é exatamente o resumo que fica: com prazo menor que 56 dias ele aprende os mesmos números.
 */
export const MIN_RAW_DAYS = 30;
export const MAX_RAW_DAYS = 3650;
export const DEFAULT_RAW_DAYS = 90;

/**
 * O que sobra de cada métrica depois do prazo: a última leitura de cada intervalo. Para o
 * totalizador, a última de cada hora mantém o consumo por hora, dia e ciclo igual ao original.
 * Métrica fora desta lista (estado de relé, status, medidas próprias) não é tocada.
 */
export const KEEP_EVERY: Record<string, string> = {
  [Metrics.VOLUME]: '1 hour',
  [Metrics.ENERGY]: '1 hour',
  [Metrics.LEVEL_PERCENT]: '15 minutes',
  [Metrics.LEVEL_CM]: '15 minutes',
  [Metrics.FLOW]: '15 minutes',
  [Metrics.PRESSURE]: '15 minutes',
  [Metrics.TEMPERATURE]: '15 minutes',
  [Metrics.BATTERY]: '1 day',
  [Metrics.SIGNAL]: '1 day',
};

const HUMAN = `coalesce(r.raw->>'source', '') IN ('manual', 'field')`;
/** Leitura do arquivo da GroupLink (Batch), o histórico oficial; depois do prazo, só com a marca. */
const FROM_FILE = `((r.raw ? 'device_id' AND r.raw->>'source' IS NULL) OR r.raw->>'source' = 'batch') AND r.metric IN ('${Metrics.VOLUME}', '${Metrics.ENERGY}')`;
/** Chegou há pouco (arquivo atrasado, reenvio): ainda pode estar na fila de um envio para fora. */
const SETTLED = `r.received_at < now() - interval '7 days'`;
const SCOPE = `r.device_id = ANY($1::uuid[]) AND r.time >= $2 AND r.time < $3`;

/**
 * Chaves das leituras que podem sair de um dia. Ficam sempre: a última do intervalo, a primeira do
 * dispositivo, a do totalizador na hora exata (corte de ciclo ou de período), as da hora de uma troca de medidor e as
 * informadas por pessoas (à mão ou em campo) e as do arquivo da GroupLink.
 * Parâmetros: $1 dispositivos, $2 e $3 início e fim do dia, $4 KEEP_EVERY em JSON.
 */
const REMOVABLE = `
  SELECT k.time, k.device_id, k.metric FROM (
    SELECT r.time, r.device_id, r.metric, ${HUMAN} OR (coalesce(r.raw, '{}') <> '{}' AND ${FROM_FILE}) AS official, ${SETTLED} AS settled, e.value = '1 hour' AS hourly,
           row_number() OVER (PARTITION BY r.device_id, r.metric, date_bin(e.value::interval, r.time, timestamptz '2000-01-01 00:00+00') ORDER BY r.time DESC) AS n,
           row_number() OVER (PARTITION BY r.device_id, r.metric ORDER BY r.time) AS nth
      FROM readings r JOIN jsonb_each_text($4::jsonb) e ON e.key = r.metric
     WHERE ${SCOPE}) k
   WHERE k.n > 1 AND NOT k.official AND k.settled
     AND NOT (k.hourly AND k.time = date_trunc('hour', k.time))
     AND (k.nth > 1 OR EXISTS (SELECT 1 FROM readings p WHERE p.device_id = k.device_id AND p.metric = k.metric AND p.time < $2))
     AND NOT EXISTS (SELECT 1 FROM meter_replacements s
                      WHERE k.device_id IN (s.old_device_id, s.new_device_id) AND date_trunc('hour', s.replaced_at) = date_trunc('hour', k.time))`;

const STRIPPABLE = `r.raw IS NOT NULL AND r.raw <> '{"source":"batch"}' AND NOT ${HUMAN} AND ${SETTLED} AND r.metric IN (SELECT jsonb_object_keys($4::jsonb))`;

export const countSql = `SELECT (SELECT count(*) FROM (${REMOVABLE}) x)::int AS removable,
  EXISTS (SELECT 1 FROM readings r WHERE ${SCOPE} AND ${STRIPPABLE}) AS strippable`;

export const deleteSql = `WITH gone AS (
    DELETE FROM readings d USING (${REMOVABLE}) x
     WHERE d.time >= $2 AND d.time < $3 AND d.time = x.time AND d.device_id = x.device_id AND d.metric = x.metric
    RETURNING 1)
  SELECT count(*)::int AS removed FROM gone`;

/** A mensagem original do provedor (maior parte do espaço) sai das leituras que ficam; a do arquivo guarda só a origem. */
export const stripSql = `UPDATE readings r SET raw = CASE WHEN ${FROM_FILE} THEN '{"source":"batch"}'::jsonb END WHERE ${SCOPE} AND ${STRIPPABLE}`;

const DAY = 86_400_000;
export const dayStart = (d: Date) => new Date(Math.floor(d.getTime() / DAY) * DAY);
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

/**
 * Dias (UTC, como as partições) a limpar nesta rodada, do mais antigo para o mais novo. Volta 3
 * dias do ponto já limpo, para pegar o que chegou atrasado.
 */
export function daysToClean(p: { oldest: Date | null; cleanedUntil: Date | null; rawDays: number; now: Date; max: number }): Date[] {
  if (!p.oldest) return [];
  const end = dayStart(addDays(p.now, -Math.max(p.rawDays, MIN_RAW_DAYS)));
  const oldest = dayStart(p.oldest);
  const back = p.cleanedUntil ? addDays(dayStart(p.cleanedUntil), -3) : oldest;
  const out: Date[] = [];
  for (let d = back > oldest ? back : oldest; d < end && out.length < p.max; d = addDays(d, 1)) out.push(d);
  return out;
}

import { AlertCondition } from '../../common/enums.js';

/**
 * Alertas que interessam a quem mora na unidade: consumo e vazamento. Falta de comunicação, bateria e
 * outras falhas do equipamento são assunto da administração.
 */
const METRICS = ['pattern_score', 'consumption_today', 'flow', 'volume'];
const LEAK = 'leak|vazament|burst';

export function isResidentAlert(alert: { source: string; code: string | null; message: string }, rule: { metric: string; condition: string } | null): boolean {
  if (rule) return METRICS.includes(rule.metric) && rule.condition !== AlertCondition.NO_DATA;
  return alert.source === 'provider' && new RegExp(LEAK, 'i').test(`${alert.code ?? ''} ${alert.message}`);
}

/** A mesma regra em SQL (a = alerts, r = alert_rules). */
export const RESIDENT_ALERT_SQL = `((r.metric IN (${METRICS.map((m) => `'${m}'`).join(', ')}) AND r.condition <> '${AlertCondition.NO_DATA}')
  OR (a.source = 'provider' AND concat_ws(' ', a.code, a.message) ~* '${LEAK}'))`;

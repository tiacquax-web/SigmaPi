import { AlertCondition } from '../../common/enums.js';

/** Avalia uma condição de comparação. `no_data` é tratado pelo verificador periódico. */
export function matches(condition: AlertCondition, value: number, threshold: number): boolean {
  switch (condition) {
    case AlertCondition.GT:
      return value > threshold;
    case AlertCondition.GTE:
      return value >= threshold;
    case AlertCondition.LT:
      return value < threshold;
    case AlertCondition.LTE:
      return value <= threshold;
    case AlertCondition.EQ:
      return value === threshold;
    case AlertCondition.NEQ:
      return value !== threshold;
    default:
      return false;
  }
}

const SYMBOL: Record<string, string> = { gt: '>', gte: '≥', lt: '<', lte: '≤', eq: '=', neq: '≠' };

export function describe(condition: AlertCondition, threshold: number): string {
  if (condition === AlertCondition.NO_DATA) return `sem leituras há mais de ${Math.round(threshold / 60)} min`;
  return `${SYMBOL[condition] ?? condition} ${threshold}`;
}

import { describe, expect, it } from 'vitest';
import { AlertCondition } from '../../common/enums.js';
import { describe as describeCondition, matches } from './alert-condition.js';

describe('alert-condition', () => {
  it.each([
    [AlertCondition.GT, 21, 20, true],
    [AlertCondition.GT, 20, 20, false],
    [AlertCondition.GTE, 20, 20, true],
    [AlertCondition.LT, 19.9, 20, true],
    [AlertCondition.LTE, 20, 20, true],
    [AlertCondition.EQ, 1, 1, true],
    [AlertCondition.NEQ, 1, 1, false],
    [AlertCondition.NO_DATA, 9999, 1, false],
  ])('%s(%d, %d) = %s', (cond, value, threshold, expected) => {
    expect(matches(cond, value, threshold)).toBe(expected);
  });

  it('descreve a condição em português', () => {
    expect(describeCondition(AlertCondition.LT, 20)).toBe('< 20');
    expect(describeCondition(AlertCondition.NO_DATA, 1800)).toBe('sem leituras há mais de 30 min');
  });
});

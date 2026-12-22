import { describe, expect, it } from 'vitest';
import { dedupeBatch } from './dedupe.js';

const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 3_600_000;
const row = (ms: number, value = 10, metric = 'volume', deviceId = 'a') => ({ time: new Date(hour + ms), deviceId, metric, value });

describe('dedupeBatch', () => {
  it('descarta a mesma leitura com milésimos diferentes', () => {
    expect(dedupeBatch([row(600_000), row(600_400)])).toHaveLength(1);
  });

  it('mantém valor, dispositivo, minuto ou hora diferentes', () => {
    expect(dedupeBatch([row(600_000), row(600_400, 10.001), row(600_400, 10, 'volume', 'b'), row(660_000)])).toHaveLength(4);
    expect(dedupeBatch([row(3_599_900), row(3_600_100)])).toHaveLength(2);
  });

  it('não mexe em nível nem em leitura antiga', () => {
    expect(dedupeBatch([row(0, 5, 'level_percent'), row(400, 5, 'level_percent')])).toHaveLength(2);
    const old = -30 * 86_400_000;
    expect(dedupeBatch([row(old), row(old + 400)])).toHaveLength(2);
  });
});

import { describe, expect, it } from 'vitest';
import { BATCH_OFFLINE_AFTER_MIN, offlineAfterMs } from './devices.service.js';

const MIN30 = 30 * 60_000;

describe('offlineAfterMs', () => {
  it('usa o padrão para conexões que não são Batch', () => {
    expect(offlineAfterMs({}, MIN30)).toBe(MIN30);
    expect(offlineAfterMs(null, MIN30)).toBe(MIN30);
  });
  it('dá mais tempo para Batch, que chega com atraso', () => {
    expect(offlineAfterMs({ batch: { driver: 's3' } }, MIN30)).toBe(BATCH_OFFLINE_AFTER_MIN * 60_000);
    expect(offlineAfterMs({ batch: { driver: 's3', offlineAfterMinutes: 900 } }, MIN30)).toBe(900 * 60_000);
  });
  it('com MQTT ligado volta ao padrão (tempo real)', () => {
    expect(offlineAfterMs({ batch: { driver: 's3' }, mqtt: { url: 'mqtts://x' } }, MIN30)).toBe(BATCH_OFFLINE_AFTER_MIN * 60_000);
  });
});

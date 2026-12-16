import { describe, expect, it } from 'vitest';
import { bandIndex, reservoirReadings } from './reservoir-band.js';
import { wantsAlert } from '../notifications/notifications.service.js';

const res = { name: 'Caixa Torre A', deviceId: 'd1', minLevelPercent: 30, maxLevelPercent: 90, settings: { labels: { critical: 'CUIDADO CRÍTICO' } } };
const at = new Date('2026-12-16T12:00:00Z');

describe('faixa do reservatório para alertas', () => {
  it('ordena as faixas de crítico a transbordo', () => {
    expect(bandIndex('critical')).toBe(0);
    expect(bandIndex('normal')).toBe(2);
    expect(bandIndex('overflow')).toBe(4);
    expect(bandIndex('unknown')).toBeNull();
  });

  it('gera nível em % quando o sensor só manda cm e a faixa com mensagem', () => {
    const out = reservoirReadings(res, { levelPercent: 25, volumeLiters: 1, status: 'low', band: 'low', measuredAt: at }, [{ metric: 'level_cm', time: at }]);
    expect(out.map((o) => o.reading.metric)).toEqual(['level_percent', 'reservoir_band']);
    expect(out[1].reading.value).toBe(1);
    expect(out[1].message).toContain('abaixo do mínimo');
    expect(out[1].message).toContain('30%');
  });

  it('não repete o nível em % quando já veio do sensor e usa o nome da faixa do cadastro', () => {
    const out = reservoirReadings(res, { levelPercent: 5, volumeLiters: 1, status: 'low', band: 'critical', measuredAt: at }, [{ metric: 'level_percent', time: at }]);
    expect(out.map((o) => o.reading.metric)).toEqual(['reservoir_band']);
    expect(out[0].message).toContain('CUIDADO CRÍTICO');
  });

  it('sem nível não gera nada', () => {
    expect(reservoirReadings(res, { levelPercent: null, volumeLiters: null, status: 'unknown', band: 'unknown', measuredAt: null }, [])).toEqual([]);
  });
});

describe('quem recebe cada alerta', () => {
  it('respeita a escolha do responsável', () => {
    expect(wantsAlert('all', true)).toBe(true);
    expect(wantsAlert(undefined, false)).toBe(true);
    expect(wantsAlert('reservoirs', true)).toBe(true);
    expect(wantsAlert('reservoirs', false)).toBe(false);
    expect(wantsAlert('meters', true)).toBe(false);
    expect(wantsAlert('meters', false)).toBe(true);
  });
});

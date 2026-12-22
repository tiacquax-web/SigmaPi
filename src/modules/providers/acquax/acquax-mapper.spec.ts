import { describe, expect, it, vi } from 'vitest';
import { AcquaxClient, AcquaxError } from './acquax-client.js';
import { acquaxAlertCode, buildMeterReadings, buildReservoirReadings, chunk, toBrasiliaIso } from './acquax-mapper.js';

const t = new Date('2026-12-21T17:00:00Z');
const res = (over: Record<string, unknown> = {}) => ({ id: 'r1', name: 'Porto Mare 1', deviceId: 'd1', heightCm: 300, settings: null, ...over });

describe('AcquaX: reservatórios', () => {
  it('data em horário de Brasília', () => {
    expect(toBrasiliaIso(t)).toBe('2026-12-21T14:00:00-03:00');
  });

  it('nível em metros a partir do level_cm, com deslocamento do sensor e extras do mesmo horário', () => {
    const out = buildReservoirReadings(
      [res({ settings: { sensorOffsetCm: 5 }, deviceName: 'Sensor 1' })],
      [
        { deviceId: 'd1', time: t, metric: 'level_cm', value: 230, unit: 'cm' },
        { deviceId: 'd1', time: t, metric: 'temperature', value: 24.456, unit: '°C' },
        { deviceId: 'd1', time: t, metric: 'battery', value: 3.6, unit: 'V' },
        { deviceId: 'd1', time: t, metric: 'signal', value: -71, unit: 'dBm' },
      ],
    );
    expect(out).toEqual([
      { reservoirName: 'Porto Mare 1', level: 2.35, readAt: '2026-12-21T14:00:00-03:00', temperature: 24.46, batteryVoltage: 3.6, signalStrength: -71, deviceName: 'Sensor 1' },
    ]);
  });

  it('sensor só em %: usa a altura; bateria em % não vai; sem nível não envia', () => {
    const out = buildReservoirReadings(
      [res()],
      [
        { deviceId: 'd1', time: t, metric: 'level_percent', value: 60, unit: '%' },
        { deviceId: 'd1', time: t, metric: 'battery', value: 80, unit: '%' },
        { deviceId: 'd1', time: new Date(t.getTime() + 60_000), metric: 'temperature', value: 20, unit: '°C' },
        { deviceId: 'outro', time: t, metric: 'level_cm', value: 100, unit: 'cm' },
      ],
    );
    expect(out).toEqual([{ reservoirName: 'Porto Mare 1', level: 1.8, readAt: '2026-12-21T14:00:00-03:00' }]);
  });

  it('usa o ID ou o nome do AcquaX quando configurado no reservatório', () => {
    const rows = [{ deviceId: 'd1', time: t, metric: 'level_cm', value: 100, unit: 'cm' }];
    expect(buildReservoirReadings([res({ settings: { acquaxName: 'Caixa A' } })], rows)[0].reservoirName).toBe('Caixa A');
    expect(buildReservoirReadings([res({ settings: { acquaxId: '42' } })], rows)[0]).toMatchObject({ reservoirId: '42' });
  });

  it('divide em lotes de 1000', () => {
    expect(chunk(Array.from({ length: 2500 }, (_, i) => i)).map((c) => c.length)).toEqual([1000, 1000, 500]);
  });
});

describe('AcquaX: cliente', () => {
  const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it('envia com Bearer e devolve 200 e 422', async () => {
    const f = reply(422, { received: 1, created: 0, errors: [{ index: 0, message: 'Reservatório não encontrado' }] });
    const r = await new AcquaxClient('ak_1_x', 'https://x/api/v1/', f as unknown as typeof fetch).post('/telemetry/reservoirs', { readings: [] });
    expect(r.status).toBe(422);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://x/api/v1/telemetry/reservoirs');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer ak_1_x');
  });

  it('401 não é para reenviar; 500 é', async () => {
    const c401 = new AcquaxClient('k', 'https://x', reply(401, {}) as unknown as typeof fetch);
    await expect(c401.post('/a', {})).rejects.toMatchObject({ status: 401, retry: false });
    const c500 = new AcquaxClient('k', 'https://x', reply(500, {}) as unknown as typeof fetch);
    await expect(c500.post('/a', {})).rejects.toBeInstanceOf(AcquaxError);
    await expect(c500.post('/a', {})).rejects.toMatchObject({ retry: true });
  });
});

describe('AcquaX: medidores', () => {
  it('última leitura de cada hora, com multiplicador; ignora outras métricas e medidores', () => {
    const at = (min: number) => new Date(t.getTime() + min * 60_000);
    const out = buildMeterReadings(
      [{ deviceId: 'd1', serialNumber: '3617387165', multiplier: 0.001 }],
      [
        { deviceId: 'd1', time: at(5), metric: 'volume', value: 1234000, unit: 'L' },
        { deviceId: 'd1', time: at(50), metric: 'volume', value: 1234500, unit: 'L' },
        { deviceId: 'd1', time: at(70), metric: 'volume', value: 1235000, unit: 'L' },
        { deviceId: 'd1', time: at(10), metric: 'battery', value: 3, unit: 'V' },
        { deviceId: 'x', time: at(10), metric: 'volume', value: 1, unit: 'm3' },
      ],
    );
    expect(out).toEqual([
      { serialNumber: '3617387165', reading: 1234.5, readAt: '2026-12-21T14:50:00-03:00' },
      { serialNumber: '3617387165', reading: 1235, readAt: '2026-12-21T15:10:00-03:00' },
    ]);
  });

  it('códigos de alarme no formato do AcquaX', () => {
    expect(acquaxAlertCode({ code: 'reverse_flow', message: '' })).toBe('REVERSE_FLOW');
    expect(acquaxAlertCode({ code: 'VAZAMENTO', message: '' })).toBe('LEAK');
    expect(acquaxAlertCode({ code: null, message: 'Consumo contínuo', ruleMetric: 'pattern_score' })).toBe('ABNORMAL_CONSUMPTION');
    expect(acquaxAlertCode({ code: null, message: 'Sem leitura', ruleCondition: 'no_data' })).toBe('NO_DATA');
    expect(acquaxAlertCode({ code: 'falha sensor', message: '' })).toBe('FALHA_SENSOR');
  });
});

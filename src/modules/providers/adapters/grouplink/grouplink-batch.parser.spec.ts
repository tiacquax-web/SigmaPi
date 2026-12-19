import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { AlertSeverity, DeviceKind } from '../../../../common/enums.js';
import { readTabularFile } from '../../batch/file-reader.js';
import { externalIdOf, normalizeKey, parseGroupLinkBatch } from './grouplink-batch.parser.js';

const FIX = join(process.cwd(), 'test/fixtures/grouplink');
const load = async (name: string) => readTabularFile(name, readFileSync(join(FIX, name)));
const opts = { timezone: 'America/Sao_Paulo' };

describe('GroupLink Batch', () => {
  it('normaliza nomes de colunas em português', () => {
    expect(normalizeKey('Data de Ativação')).toBe('data_de_ativacao');
    expect(normalizeKey('Device Id')).toBe('device_id');
  });

  it('canal 1 é o próprio dispositivo, canais extras ganham sufixo', () => {
    expect(externalIdOf(128432, 1)).toBe('128432');
    expect(externalIdOf(128432, '2')).toBe('128432:2');
    expect(externalIdOf('9', undefined)).toBe('9');
  });

  it('lê o relatório de leituras: volume em m³, bateria e horário de São Paulo', async () => {
    const name = 'reading.hrm.water.2025-06-02T05-00.csv';
    const r = parseGroupLinkBatch(name, await load(name), opts);
    expect(r.kind).toBe('readings');
    const volumes = r.readings.filter((x) => x.metric === 'volume');
    expect(volumes).toHaveLength(5);
    expect(volumes[0]).toMatchObject({ externalDeviceId: '128432', value: 152.1, unit: 'm3' });
    // 00:00 em São Paulo (UTC-3) = 03:00 UTC
    expect(volumes[0].time.toISOString()).toBe('2025-06-02T03:00:00.000Z');
    expect(r.readings.filter((x) => x.metric === 'battery')).toHaveLength(5);
    expect(r.devices).toEqual([
      expect.objectContaining({ externalId: '128432', name: 'Hidrômetro Rua das Palmeiras, 45', kind: DeviceKind.METER }),
    ]);
  });

  it('lê alarmes com severidade e descrição em português', async () => {
    const name = 'alarm.hrm.water.2025-06-02T05-00.csv';
    const r = parseGroupLinkBatch(name, await load(name), opts);
    expect(r.kind).toBe('alarms');
    expect(r.alarms.map((a) => [a.code, a.severity, a.message])).toEqual([
      ['LEAKAGE', AlertSeverity.INFO, 'GroupLink: Vazamento (LEAKAGE)'],
      ['REVERSE_FLOW', AlertSeverity.CRITICAL, 'GroupLink: Fluxo reverso (REVERSE_FLOW)'],
    ]);
  });

  it('lê o inventário com separador ; e vírgula decimal', async () => {
    const r = parseGroupLinkBatch('inventario.csv', await load('inventario.csv'), opts);
    expect(r.kind).toBe('inventory');
    expect(r.devices[0]).toMatchObject({
      externalId: '128432',
      name: 'Hidrômetro Rua das Palmeiras, 45',
      location: { latitude: -25.4284, longitude: -49.2733, address: 'Rua das Palmeiras, 45 - Curitiba/PR', site: 'Zona Norte' },
    });
    expect(r.devices[0].metadata).toMatchObject({ model: 'GL-W200', activatedAt: '2025-01-12T11:15:00.000Z' });
  });

  it('lê a última leitura dos dispositivos', () => {
    const r = parseGroupLinkBatch(
      'latest.csv',
      [{ device_id: '128433', read_at: '2025-06-02T03:05:40', last_reading: '203.870', unit: 'm3', alerts: 'Consumo Zero', name: 'Av. Sete' }],
      opts,
    );
    expect(r.kind).toBe('latest');
    expect(r.readings[0]).toMatchObject({ externalDeviceId: '128433', value: 203.87, metric: 'volume' });
    expect(r.devices[0].metadata).toMatchObject({ activeAlerts: 'Consumo Zero' });
  });

  it('ignora o arquivo de teste de credenciais', () => {
    expect(parseGroupLinkBatch('Teste de credenciais GroupLinkOne.csv', [{ a: 1 }]).kind).toBe('ignored');
  });
});

describe('avisos do leitor GroupLink', () => {
  it('explica quando as linhas de leitura são descartadas', () => {
    const rows = [{ device_id: '1', reading: '1,5', reading_date: 'ontem' }];
    const r = parseGroupLinkBatch('x_events_1.csv.gz', rows);
    expect(r.readings).toHaveLength(0);
    expect(r.warnings?.[0]).toContain('sem data válida');
  });
  it('lista as colunas de um arquivo não reconhecido', () => {
    const r = parseGroupLinkBatch('x.csv', [{ foo: '1', bar: '2' }]);
    expect(r.kind).toBe('ignored');
    expect(r.warnings?.[0]).toContain('foo, bar');
  });
});

describe('relatórios reais de dezembro/2026 (pasta events/, .csv.gz, ";")', () => {
  const load = async (name: string) =>
    readTabularFile(name, readFileSync(join(process.cwd(), 'test/fixtures/grouplink', name)));

  it('Última Leitura com "dd/mm/aaaa, hh:mm:ss GMT-3" vira leitura de volume', async () => {
    const name = 'abc123_events_20261219150000.csv.gz';
    const r = parseGroupLinkBatch(name, await load(name), { timezone: 'UTC' });
    expect(r.kind).toBe('latest');
    expect(r.readings).toHaveLength(2);
    expect(r.readings[0]).toMatchObject({ externalDeviceId: '1000000001', value: 208.735, unit: 'm3' });
    expect(r.readings[0].time.toISOString()).toBe('2026-12-19T14:51:02.000Z');
    // sem read_at: usa last_seen_epoch
    expect(r.readings[1].time.getTime()).toBe(1797682024176);
    expect(r.warnings).toBeUndefined();
  });

  it('alarmes em português ("tipo_alarme", "aberta_em (GMT-03)") ignorando os resolvidos', async () => {
    const name = 'def456_events_20261219150000.csv.gz';
    const r = parseGroupLinkBatch(name, await load(name), { timezone: 'UTC' });
    expect(r.kind).toBe('alarms');
    expect(r.alarms).toHaveLength(1);
    expect(r.alarms[0]).toMatchObject({ externalDeviceId: '1000000001', code: 'VAZAMENTO' });
    expect(r.alarms[0].time.toISOString()).toBe('2026-12-19T13:00:00.000Z');
  });
});

/**
 * Backend simulado para o modo demonstração. Gera dados realistas e determinísticos
 * (consumo com picos de manhã e à noite, reservatórios enchendo e esvaziando) para
 * mostrar o painel funcionando sem servidor. Nada aqui é usado em produção.
 */
import { registerBillingDemo } from './demoBilling';
import { registerResidentsDemo } from './demoResidents';
import type { AuditItem,
  Alert,
  AlertRule,
  ApiKey,
  Bucket,
  Connection,
  Device,
  DeviceKind,
  LatestReading,
  Meter,
  MeterReplacement,
  Reservoir,
  CondoContact,
  Condominium,
  NotificationEntry,
  Unit,
  User,
  WebhookSub,
} from './types';
import { demoAnalysis } from './demoAnalysis';

const H = 3_600_000;
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString();

/** Ruído determinístico em [0, 1). */
function noise(a: number, b: number) {
  const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

// ---------------------------------------------------------------- cadastro
const connections: Connection[] = [
  { id: uid(1), providerCode: 'grouplink', name: 'GroupLink · Condomínios SP', enabled: true, settings: { batch: { driver: 's3', bucket: 'sigmapi-grouplink', region: 'sa-east-1' }, mqtt: { url: 'mqtts://broker.exemplo:8883', topics: ['grouplink/#'] } }, lastSyncAt: iso(Date.now() - 40_000), lastError: null, createdAt: iso(Date.now() - 40 * 24 * H) },
  { id: uid(2), providerCode: 'tim', name: 'TIM · SPC Manager', enabled: true, settings: { filters: { units: [] }, limits: { pollIntervalMinutes: 60 }, mqtt: { url: 'mqtts://spc-api.nouvenn.com:8883', topics: ['spc/integration/custom/consumption'], clientIdFromUsername: true } }, lastSyncAt: iso(Date.now() - 70_000), lastError: null, createdAt: iso(Date.now() - 20 * 24 * H), nextSyncAt: iso(Date.now() + 14 * 60_000), health: { status: 'ok', checkedAt: iso(Date.now() - 70_000), services: [{ name: 'Plataforma', status: 'ok' }, { name: 'Broker MQTT', status: 'ok' }, { name: 'Banco de dados', status: 'ok' }, { name: 'Fila de mensagens', status: 'ok' }] } },
  { id: uid(3), providerCode: 'metam', name: 'Metam · Industrial', enabled: true, settings: {}, lastSyncAt: iso(Date.now() - 9 * 60_000), lastError: 'Tempo de resposta acima de 30 s na última coleta', createdAt: iso(Date.now() - 6 * 24 * H) },
];

interface Spec {
  name: string;
  kind: DeviceKind;
  conn: number;
  lat: number;
  lng: number;
  site: string;
  base?: number; // m³/h médio (água) ou kW (energia)
  utility?: 'water' | 'energy' | 'gas';
  unit?: string;
  group: string;
  capacity?: number;
  phase?: number;
  offline?: boolean;
  leak?: boolean;
}

const specs: Spec[] = [
  { name: 'Hidrômetro Torre A · Apto 101', kind: 'meter', conn: 1, lat: -23.5613, lng: -46.6565, site: 'Condomínio Paulista Center', base: 0.028, utility: 'water', unit: 'm3', group: 'Condomínio Paulista Center' },
  { name: 'Hidrômetro Torre A · Apto 102', kind: 'meter', conn: 1, lat: -23.5615, lng: -46.6561, site: 'Condomínio Paulista Center', base: 0.022, utility: 'water', unit: 'm3', group: 'Condomínio Paulista Center', leak: true },
  { name: 'Hidrômetro Torre A · Apto 201', kind: 'meter', conn: 1, lat: -23.5611, lng: -46.6568, site: 'Condomínio Paulista Center', base: 0.031, utility: 'water', unit: 'm3', group: 'Condomínio Paulista Center' },
  { name: 'Hidrômetro Torre B · Apto 101', kind: 'meter', conn: 1, lat: -23.5619, lng: -46.6559, site: 'Condomínio Paulista Center', base: 0.019, utility: 'water', unit: 'm3', group: 'Condomínio Paulista Center' },
  { name: 'Hidrômetro Geral · Paulista Center', kind: 'meter', conn: 1, lat: -23.5617, lng: -46.6563, site: 'Condomínio Paulista Center', base: 1.9, utility: 'water', unit: 'm3', group: 'Condomínio Paulista Center' },
  { name: 'Hidrômetro Bloco 1 · Vila Mariana', kind: 'meter', conn: 1, lat: -23.5891, lng: -46.6347, site: 'Residencial Vila Mariana', base: 0.62, utility: 'water', unit: 'm3', group: 'Residencial Vila Mariana' },
  { name: 'Hidrômetro Bloco 2 · Vila Mariana', kind: 'meter', conn: 1, lat: -23.5897, lng: -46.6341, site: 'Residencial Vila Mariana', base: 0.55, utility: 'water', unit: 'm3', group: 'Residencial Vila Mariana', offline: true },
  { name: 'Hidrômetro Loja 03 · Shopping Norte', kind: 'meter', conn: 1, lat: -23.5098, lng: -46.6256, site: 'Shopping Norte', base: 0.12, utility: 'water', unit: 'm3', group: 'Shopping Norte' },
  { name: 'Macromedidor DMC Pinheiros', kind: 'meter', conn: 2, lat: -23.5662, lng: -46.6918, site: 'Setor Pinheiros', base: 48, utility: 'water', unit: 'm3', group: 'Saneamento Oeste' },
  { name: 'Macromedidor DMC Butantã', kind: 'meter', conn: 2, lat: -23.5715, lng: -46.7088, site: 'Setor Butantã', base: 36, utility: 'water', unit: 'm3', group: 'Saneamento Oeste' },
  { name: 'Medidor de energia · Bombas Pinheiros', kind: 'meter', conn: 2, lat: -23.5668, lng: -46.6925, site: 'Estação elevatória Pinheiros', base: 42, utility: 'energy', unit: 'kWh', group: 'Saneamento Oeste' },
  { name: 'Medidor de energia · Linha 2', kind: 'meter', conn: 3, lat: -23.6512, lng: -46.5332, site: 'Planta Santo André', base: 180, utility: 'energy', unit: 'kWh', group: 'Planta Santo André' },
  { name: 'Medidor de gás · Caldeira 1', kind: 'meter', conn: 3, lat: -23.6518, lng: -46.5325, site: 'Planta Santo André', base: 14, utility: 'gas', unit: 'm3', group: 'Planta Santo André' },
  { name: 'Hidrômetro processo · Planta SA', kind: 'meter', conn: 3, lat: -23.6509, lng: -46.5339, site: 'Planta Santo André', base: 6.5, utility: 'water', unit: 'm3', group: 'Planta Santo André' },
  { name: 'Caixa superior · Torre A', kind: 'reservoir', conn: 1, lat: -23.5612, lng: -46.6566, site: 'Condomínio Paulista Center', capacity: 30000, phase: 0, group: 'Condomínio Paulista Center' },
  { name: 'Caixa superior · Torre B', kind: 'reservoir', conn: 1, lat: -23.5618, lng: -46.656, site: 'Condomínio Paulista Center', capacity: 30000, phase: 2.1, group: 'Condomínio Paulista Center' },
  { name: 'Cisterna · Paulista Center', kind: 'reservoir', conn: 1, lat: -23.5616, lng: -46.6562, site: 'Condomínio Paulista Center', capacity: 80000, phase: 4.2, group: 'Condomínio Paulista Center' },
  { name: 'Reservatório elevado · Vila Mariana', kind: 'reservoir', conn: 1, lat: -23.5894, lng: -46.6344, site: 'Residencial Vila Mariana', capacity: 45000, phase: 1.3, group: 'Residencial Vila Mariana' },
  { name: 'Reservatório R1 · Setor Pinheiros', kind: 'reservoir', conn: 2, lat: -23.5631, lng: -46.6982, site: 'Setor Pinheiros', capacity: 2_000_000, phase: 3.3, group: 'Saneamento Oeste' },
  { name: 'Reservatório R2 · Butantã', kind: 'reservoir', conn: 2, lat: -23.5752, lng: -46.7141, site: 'Setor Butantã', capacity: 1_500_000, phase: 5.5, group: 'Saneamento Oeste' },
  { name: 'Tanque de água industrial · Planta SA', kind: 'reservoir', conn: 3, lat: -23.6514, lng: -46.5329, site: 'Planta Santo André', capacity: 120000, phase: 0.7, group: 'Planta Santo André' },
  { name: 'Gateway LoRa · Paulista Center', kind: 'gateway', conn: 1, lat: -23.5614, lng: -46.6564, site: 'Condomínio Paulista Center', group: 'Condomínio Paulista Center' },
  { name: 'Gateway NB-IoT · Pinheiros', kind: 'gateway', conn: 2, lat: -23.5665, lng: -46.6921, site: 'Setor Pinheiros', group: 'Saneamento Oeste' },
];

const devices: Device[] = specs.map((s, i) => ({
  id: uid(100 + i),
  connectionId: uid(s.conn),
  externalId: `${['GL', 'TIM', 'MT'][s.conn - 1]}-${(48213 + i * 37).toString(16).toUpperCase()}`,
  name: s.name,
  kind: s.kind,
  status: s.offline ? 'offline' : 'online',
  lastSeenAt: iso(Date.now() - (s.offline ? 7 * H + 1200_000 : 20_000 + noise(i, 1) * 90_000)),
  location: { latitude: s.lat, longitude: s.lng, site: s.site, address: s.site },
  metadata: { firmware: `v${2 + (i % 3)}.${i % 7}.${i % 4}`, protocolo: ['LoRaWAN', 'NB-IoT', 'Modbus TCP'][s.conn - 1], ...(s.name === 'Caixa superior · Torre A' ? { provider: 'metam', locationId: 72261 } : {}) },
  createdAt: iso(Date.now() - (30 + i) * 24 * H),
}));
const specOf = new Map(devices.map((d, i) => [d.id, specs[i]]));
const indexOf = new Map(devices.map((d, i) => [d.id, i]));

const meters: Meter[] = devices
  .filter((d) => d.kind === 'meter')
  .map((d, i) => {
    const s = specOf.get(d.id)!;
    return {
      id: uid(300 + i),
      deviceId: d.id,
      code: `${s.utility === 'energy' ? 'EN' : s.utility === 'gas' ? 'GS' : 'HD'}-${String(10230 + i * 17)}`,
      name: s.name,
      utility: s.utility!,
      unit: s.unit!,
      consumerUnit: s.name.split('·')[1]?.trim() ?? null,
      groupName: s.group,
      multiplier: 1,
      active: true,
    };
  });

const reservoirs: Reservoir[] = devices
  .filter((d) => d.kind === 'reservoir')
  .map((d, i) => {
    const s = specOf.get(d.id)!;
    return {
      id: uid(400 + i),
      deviceId: d.id,
      name: s.name,
      groupName: s.group,
      capacityLiters: s.capacity!,
      heightCm: 250,
      minLevelPercent: 20,
      maxLevelPercent: 95,
      active: true,
      // Formatos e faixas variados para a demonstração; o primeiro imita um reservatório da Metam.
      settings: { criticalLevelPercent: 10, overflowLevelPercent: 98, shape: (['cilindro', 'caixa', 'cisterna'] as const)[i % 3], ...(i === 0 ? { labels: { critical: 'CUIDADO CRÍTICO', overflow: 'CUIDADO TRANSBORDO' }, syncFromProvider: true } : {}) },
      source: i === 0 ? 'metam' : null,
      providerData:
        i === 0
          ? {
              provider: 'metam',
              supervisoryName: 'Supervisório Paulista Center',
              trend: 'down',
              dailyConsumption: 18.6,
              consumptionUnit: 'm³',
              communicating: true,
              lastReport: iso(Date.now() - 4 * 60_000),
              alertWithoutCommunication: true,
              delayedCommunicationAlertMinutes: 10,
              hourlyConsumption: Array.from({ length: new Date().getHours() + 1 }, (_, h) => {
                const d = new Date();
                d.setHours(h, 0, 0, 0);
                return { time: d.toISOString(), value: Math.round((0.4 + Math.max(0, Math.sin(((h - 5) / 24) * Math.PI * 2)) * 3.5) * 10) / 10 };
              }),
            }
          : null,
    };
  });

// ---------------------------------------------------------------- sinais
const LOCAL_OFFSET = -3; // horário de Brasília

/** Vazão/potência instantânea: picos às 7h e às 19h, vale de madrugada. */
function rate(deviceId: string, ms: number): number {
  const s = specOf.get(deviceId)!;
  const i = indexOf.get(deviceId)!;
  const h = ms / H + LOCAL_OFFSET;
  const shape = 1 + 0.55 * Math.sin((2 * Math.PI * (h - 13)) / 24) + 0.3 * Math.sin((4 * Math.PI * (h - 4)) / 24);
  const jitter = 0.85 + 0.3 * noise(i, Math.floor(ms / 300_000));
  const leak = s.leak ? 0.35 : 0;
  return (s.base ?? 1) * (Math.max(0.08, shape) * jitter + leak);
}

/** Totalizador: integral analítica da curva (sem ruído) desde uma origem fixa. */
function totalizer(deviceId: string, ms: number): number {
  const s = specOf.get(deviceId)!;
  const i = indexOf.get(deviceId)!;
  const h = ms / H + LOCAL_OFFSET;
  const integral =
    h -
    ((0.55 * 24) / (2 * Math.PI)) * Math.cos((2 * Math.PI * (h - 13)) / 24) -
    ((0.3 * 24) / (4 * Math.PI)) * Math.cos((4 * Math.PI * (h - 4)) / 24);
  const origin = 1_765_000_000_000 / H;
  return 1500 + i * 731 + (s.base ?? 1) * (integral - origin + (s.leak ? 0.35 * (h - origin) : 0));
}

/** Nível do reservatório: ciclos de enchimento/consumo; Torre B esvaziando. */
function level(deviceId: string, ms: number): number {
  const s = specOf.get(deviceId)!;
  const i = indexOf.get(deviceId)!;
  const h = ms / H;
  const draining = s.name.includes('Torre B');
  const base = draining ? 16 + 10 * Math.sin((2 * Math.PI * h) / 30 + s.phase!) : 62 + 24 * Math.sin((2 * Math.PI * h) / (9 + i % 4) + s.phase!);
  return Math.max(0, Math.min(100, base + 1.2 * (noise(i, Math.floor(ms / 60_000)) - 0.5)));
}

function metricsOf(d: Device): string[] {
  const s = specOf.get(d.id)!;
  if (d.kind === 'reservoir') return ['level_percent', 'level_cm', 'battery', 'signal'];
  if (d.kind === 'gateway') return ['signal', 'temperature'];
  if (s.utility === 'energy') return ['energy', 'power', 'signal'];
  return ['volume', 'flow', 'battery', 'signal'];
}

function unitOf(metric: string, d: Device) {
  const s = specOf.get(d.id)!;
  return (
    ({ volume: 'm3', flow: 'm3/h', energy: 'kWh', power: 'kW', level_percent: '%', level_cm: 'cm', battery: '%', signal: 'dBm', temperature: '°C' } as Record<string, string>)[metric] ??
    s.unit ??
    null
  );
}

function valueAt(d: Device, metric: string, ms: number): number {
  const i = indexOf.get(d.id)!;
  switch (metric) {
    case 'volume':
    case 'energy':
      return Math.round(totalizer(d.id, ms) * 1000) / 1000;
    case 'flow':
    case 'power':
      return Math.round(rate(d.id, ms) * 1000) / 1000;
    case 'level_percent':
      return Math.round(level(d.id, ms) * 10) / 10;
    case 'level_cm':
      return Math.round(level(d.id, ms) * 2.5);
    case 'battery':
      return Math.round(96 - i * 2.7 - ((ms / H) % 720) / 200);
    case 'signal':
      return Math.round(-72 - (i % 6) * 4 - 6 * noise(i, Math.floor(ms / 600_000)));
    case 'temperature':
      return Math.round((24 + 5 * Math.sin((2 * Math.PI * (ms / H - 15)) / 24)) * 10) / 10;
    default:
      return 0;
  }
}

/** Instante da "última leitura" do dispositivo (offline para de enviar). */
function lastTime(d: Device) {
  const now = Date.now();
  return d.status === 'offline' ? new Date(d.lastSeenAt!).getTime() : now - (now % 60_000);
}

function latestOf(d: Device, metric?: string): LatestReading[] {
  const t = lastTime(d);
  return metricsOf(d)
    .filter((m) => !metric || m === metric)
    .map((m) => ({ deviceId: d.id, metric: m, time: iso(t), value: valueAt(d, m, t), unit: unitOf(m, d) }));
}

function reservoirState(r: Reservoir) {
  const d = devices.find((x) => x.id === r.deviceId);
  if (!d) return { levelPercent: null, volumeLiters: null, status: 'unknown' as const, band: 'unknown' as const, measuredAt: null };
  const t = lastTime(d);
  const lv = Math.round(level(d.id, t) * 10) / 10;
  return {
    levelPercent: lv,
    volumeLiters: Math.round((lv / 100) * r.capacityLiters),
    status: lv < r.minLevelPercent ? ('low' as const) : lv > r.maxLevelPercent ? ('high' as const) : ('normal' as const),
    band:
      lv < (r.settings?.criticalLevelPercent ?? -1)
        ? ('critical' as const)
        : lv < r.minLevelPercent
          ? ('low' as const)
          : lv >= (r.settings?.overflowLevelPercent ?? 101)
            ? ('overflow' as const)
            : lv > r.maxLevelPercent
              ? ('high' as const)
              : ('normal' as const),
    measuredAt: iso(t),
  };
}

const BUCKET_MS: Record<Bucket, number> = {
  '5 minutes': 300_000,
  '15 minutes': 900_000,
  '1 hour': H,
  '1 day': 24 * H,
  '1 week': 7 * 24 * H,
  '1 month': 30 * 24 * H,
};

function series(d: Device, metric: string, from: number, to: number, bucket: Bucket) {
  const step = BUCKET_MS[bucket];
  const end = Math.min(to, lastTime(d));
  const out = [];
  for (let t = Math.floor(from / step) * step; t < end && out.length < 800; t += step) {
    const samples = [0, 0.25, 0.5, 0.75, 0.999].map((f) => valueAt(d, metric, Math.min(end, t + f * step)));
    out.push({
      time: iso(t),
      avg: samples.reduce((a, b) => a + b, 0) / samples.length,
      min: Math.min(...samples),
      max: Math.max(...samples),
      last: samples[samples.length - 1],
      count: Math.max(1, Math.round(step / 60_000)),
    });
  }
  return out;
}

function raw(d: Device, from: number, to: number, metric?: string) {
  const out = [];
  const end = Math.min(to, lastTime(d));
  for (let t = end - (end % 300_000); t >= from && out.length < 400; t -= 300_000) {
    for (const m of metricsOf(d)) if (!metric || m === metric) out.push({ time: iso(t), metric: m, value: valueAt(d, m, t), unit: unitOf(m, d) });
  }
  return out;
}

// ---------------------------------------------------------------- alertas
const rules: AlertRule[] = [
  { id: uid(500), name: 'Reservatório abaixo de 20%', deviceId: null, deviceKind: 'reservoir', metric: 'level_percent', condition: 'lt', threshold: 20, severity: 'critical', autoResolve: true, notify: { emails: ['operacao@sigmapi.com.br'] }, enabled: true },
  { id: uid(501), name: 'Reservatório acima de 95% (transbordo)', deviceId: null, deviceKind: 'reservoir', metric: 'level_percent', condition: 'gt', threshold: 95, severity: 'warning', autoResolve: true, notify: {}, enabled: true },
  { id: uid(502), name: 'Dispositivo sem comunicação há 1 hora', deviceId: null, deviceKind: null, metric: 'volume', condition: 'no_data', threshold: 3600, severity: 'warning', autoResolve: true, notify: { emails: ['campo@sigmapi.com.br'] }, enabled: true },
  { id: uid(503), name: 'Bateria baixa', deviceId: null, deviceKind: null, metric: 'battery', condition: 'lt', threshold: 25, severity: 'info', autoResolve: true, notify: {}, enabled: true },
  { id: uid(504), name: 'Vazão alta no macromedidor Pinheiros', deviceId: uid(108), deviceKind: null, metric: 'flow', condition: 'gt', threshold: 90, severity: 'critical', autoResolve: false, notify: { webhookUrls: ['https://erp.exemplo.com.br/webhooks/sigmapi'] }, enabled: true },
];

let alertSeq = 600;
const alerts: Alert[] = [
  { id: uid(alertSeq++), ruleId: uid(500), deviceId: uid(115), severity: 'critical', status: 'open', message: 'Caixa superior · Torre B: nível 14,8% (mínimo 20%)', value: 14.8, triggeredAt: iso(Date.now() - 26 * 60_000) },
  { id: uid(alertSeq++), ruleId: uid(502), deviceId: uid(106), severity: 'warning', status: 'open', message: 'Hidrômetro Bloco 2 · Vila Mariana sem comunicação há 7 h', value: null, triggeredAt: iso(Date.now() - 6 * H) },
  { id: uid(alertSeq++), ruleId: null, source: 'provider', code: 'LEAKAGE', deviceId: uid(101), severity: 'warning', status: 'acknowledged', message: 'GroupLink: vazamento detectado no Apto 102', value: 0.36, triggeredAt: iso(Date.now() - 9 * H), acknowledgedAt: iso(Date.now() - 8 * H), acknowledgedBy: 'Equipe de campo' },
  { id: uid(alertSeq++), ruleId: uid(503), deviceId: uid(113), severity: 'info', status: 'open', message: 'Hidrômetro processo · Planta SA: bateria em 23%', value: 23, triggeredAt: iso(Date.now() - 3 * H) },
  { id: uid(alertSeq++), ruleId: uid(501), deviceId: uid(118), severity: 'warning', status: 'resolved', message: 'Reservatório R1 · Setor Pinheiros: nível 96,1% (máximo 95%)', value: 96.1, triggeredAt: iso(Date.now() - 20 * H), resolvedAt: iso(Date.now() - 19 * H) },
  { id: uid(alertSeq++), ruleId: uid(504), deviceId: uid(108), severity: 'critical', status: 'resolved', message: 'Macromedidor DMC Pinheiros: vazão 97,4 m³/h (limite 90)', value: 97.4, triggeredAt: iso(Date.now() - 30 * H), resolvedAt: iso(Date.now() - 29 * H), acknowledgedBy: 'Ana Souza' },
  { id: uid(alertSeq++), ruleId: uid(500), deviceId: uid(115), severity: 'critical', status: 'resolved', message: 'Caixa superior · Torre B: nível 18,2% (mínimo 20%)', value: 18.2, triggeredAt: iso(Date.now() - 50 * H), resolvedAt: iso(Date.now() - 47 * H) },
];

// ---------------------------------------------------------------- integrações e usuários
const apiKeys: ApiKey[] = [
  { id: uid(700), name: 'ERP financeiro', prefix: 'sk_sigmapi_x8Qa', scopes: ['devices:read', 'readings:read', 'reports:read'], enabled: true, expiresAt: null, lastUsedAt: iso(Date.now() - 4 * 60_000), createdAt: iso(Date.now() - 15 * 24 * H) },
  { id: uid(701), name: 'App do síndico', prefix: 'sk_sigmapi_Lm2c', scopes: ['devices:read', 'alerts:read', 'realtime'], enabled: true, expiresAt: null, lastUsedAt: iso(Date.now() - 2 * H), createdAt: iso(Date.now() - 9 * 24 * H) },
];
const webhooks: WebhookSub[] = [
  { id: uid(800), name: 'Faturamento', url: 'https://faturamento.exemplo.com.br/hooks/sigmapi', events: ['readings.ingested'], enabled: true, lastStatus: '200', lastDeliveryAt: iso(Date.now() - 50_000) },
  { id: uid(801), name: 'Central de chamados', url: 'https://chamados.exemplo.com.br/api/sigmapi', events: ['alert.opened', 'alert.updated'], enabled: true, lastStatus: '200', lastDeliveryAt: iso(Date.now() - 26 * 60_000) },
];
const users: User[] = [
  { id: uid(900), name: 'Ana Souza', email: 'ana@sigmapi.com.br', role: 'admin', active: true, lastLoginAt: iso(Date.now()), createdAt: iso(Date.now() - 40 * 24 * H) },
  { id: uid(901), name: 'Central de Operações', email: 'operacao@sigmapi.com.br', role: 'operator', active: true, lastLoginAt: iso(Date.now() - 3 * H), createdAt: iso(Date.now() - 30 * 24 * H) },
  { id: uid(903), name: 'Lar Administradora', email: 'contato@laradm.com.br', role: 'viewer', active: true, get condominiumIds() { return [condos[0].id, condos[1].id]; }, lastLoginAt: iso(Date.now() - 5 * H), createdAt: iso(Date.now() - 12 * 24 * H) },
  { id: uid(902), name: 'Diretoria', email: 'diretoria@sigmapi.com.br', role: 'viewer', active: true, lastLoginAt: iso(Date.now() - 2 * 24 * H), createdAt: iso(Date.now() - 30 * 24 * H) },
];
// ---------------------------------------------------------------- empresas (multiempresa)
const DAY = 86_400_000;
const platformUsage = () => ({ meters: meters.length, devices: devices.length, condominiums: condos.length, users: users.length, readings24h: devices.length * 288 });
const tenants: any[] = [
  { id: 'tnt-0', slug: 'sigmapi', name: 'SigmaPi', isPlatform: true, active: true, branding: { productName: 'SigmaPi' }, domains: [], limits: {}, notes: null, createdAt: iso(Date.now() - 120 * DAY), usage: null },
  { id: 'tnt-1', slug: 'hidro-gestao', name: 'Hidro Gestão', isPlatform: false, active: true, branding: { productName: 'Hidro Gestão', primaryColor: '#0f9d58', supportEmail: 'suporte@hidrogestao.com.br' }, domains: ['painel.hidrogestao.com.br'], limits: { maxMeters: 1500, maxCondominiums: 40, maxUsers: 25 }, notes: 'Contrato anual, cobrança por medidor.', createdAt: iso(Date.now() - 60 * DAY), usage: { meters: 1284, devices: 1290, condominiums: 31, users: 14, readings24h: 369_792 } },
  { id: 'tnt-2', slug: 'aquaplan', name: 'AquaPlan Administradora', isPlatform: false, active: true, branding: { productName: 'AquaPlan Monitor', primaryColor: '#7b3fe4' }, domains: [], limits: { maxMeters: 400, maxCondominiums: 10, maxUsers: 10 }, notes: null, createdAt: iso(Date.now() - 21 * DAY), usage: { meters: 388, devices: 388, condominiums: 9, users: 6, readings24h: 111_744 } },
  { id: 'tnt-3', slug: 'condoluz', name: 'CondoLuz', isPlatform: false, active: false, branding: { productName: 'CondoLuz', primaryColor: '#f2a600' }, domains: [], limits: { maxMeters: 200 }, notes: 'Suspensa: aguardando renovação.', createdAt: iso(Date.now() - 200 * DAY), usage: { meters: 120, devices: 120, condominiums: 4, users: 3, readings24h: 0 } },
];
const brandOf = (t: any) => ({ tenantId: t.id, slug: t.slug, name: t.name, productName: t.branding.productName || t.name, logoUrl: t.branding.logoUrl ?? null, primaryColor: t.branding.primaryColor ?? null, supportEmail: t.branding.supportEmail || t.profile?.email || null, supportPhone: t.profile?.phone || null, isPlatform: t.isPlatform, showPoweredBy: !t.isPlatform && !!t.branding.showPoweredBy });
const demoUser = { id: users[0].id, name: users[0].name, email: users[0].email, role: 'admin' as const, tenantId: 'tnt-0', isPlatformAdmin: true, actingAsTenant: false, resident: true, get tenant() { return brandOf(tenants[0]); } };
const mergeBrand = (saved: any, patch: any = {}) => {
  const out = { ...saved, ...patch };
  for (const k of Object.keys(out)) if (out[k] === '' || out[k] === null || out[k] === undefined) delete out[k];
  return out;
};

// ---------------------------------------------------------------- relatórios
function startOfLocalDay(ms: number, daysAgo = 0) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime() - daysAgo * 24 * H;
}

function consumptionReport(q: URLSearchParams) {
  const to = q.get('to') ? Date.parse(q.get('to')!) : Date.now();
  const from = q.get('from') ? Date.parse(q.get('from')!) : to - 24 * H;
  const bucket = (q.get('bucket') as Bucket) ?? '1 day';
  const step = BUCKET_MS[bucket];
  const group = q.get('group');
  const list = meters.filter((m) => !group || m.groupName === group);
  const rows: Record<string, string | number | null>[] = [];
  const totals = list.map((m) => {
    const d = devices.find((x) => x.id === m.deviceId)!;
    const end = Math.min(to, lastTime(d));
    let total = 0;
    for (let t = Math.floor(from / step) * step; t < end; t += step) {
      const a = Math.max(t, from);
      const b = Math.min(t + step, end);
      if (b <= a) continue;
      const c = totalizer(d.id, b) - totalizer(d.id, a);
      total += c;
      rows.push({ medidor: m.code, nome: m.name, unidade_consumidora: m.consumerUnit, grupo: m.groupName, periodo: iso(t), consumo: round(c), leitura: round(totalizer(d.id, b)), unidade: m.unit });
    }
    return { meterId: m.id, code: m.code, name: m.name, total: round(total), unit: m.unit };
  });
  return { period: { from: iso(from), to: iso(to), bucket }, totals, rows };
}

function reservoirReport(q: URLSearchParams) {
  const to = q.get('to') ? Date.parse(q.get('to')!) : Date.now();
  const from = q.get('from') ? Date.parse(q.get('from')!) : to - 24 * H;
  const bucket = (q.get('bucket') as Bucket) ?? '1 day';
  const rows: Record<string, string | number | null>[] = [];
  for (const r of reservoirs) {
    const d = devices.find((x) => x.id === r.deviceId)!;
    for (const p of series(d, 'level_percent', from, to, bucket)) {
      rows.push({ reservatorio: r.name, grupo: r.groupName, periodo: p.time, nivel_min_pct: round(p.min), nivel_medio_pct: round(p.avg), nivel_max_pct: round(p.max), abaixo_do_minimo: p.min < r.minLevelPercent ? 'sim' : 'não' });
    }
  }
  return { period: { from: iso(from), to: iso(to), bucket }, rows };
}

function alertsReport() {
  const map = new Map<string, { regra: string; severidade: string; status: string; quantidade: number; duracao_media_min: number }>();
  for (const a of alerts) {
    const rule = rules.find((r) => r.id === a.ruleId)?.name ?? 'Insight automático';
    const key = `${rule}|${a.severity}|${a.status}`;
    const dur = ((a.resolvedAt ? Date.parse(a.resolvedAt) : Date.now()) - Date.parse(a.triggeredAt)) / 60_000;
    const cur = map.get(key) ?? { regra: rule, severidade: a.severity, status: a.status, quantidade: 0, duracao_media_min: 0 };
    cur.duracao_media_min = round((cur.duracao_media_min * cur.quantidade + dur) / (cur.quantidade + 1), 1);
    cur.quantidade++;
    map.set(key, cur);
  }
  return { period: { from: iso(Date.now() - 24 * H), to: iso(Date.now()) }, rows: [...map.values()] };
}

function toCsv(rows: Record<string, unknown>[]) {
  if (!rows.length) return '﻿';
  const headers = Object.keys(rows[0]);
  const esc = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v).replace('.', ',') : String(v));
  return '﻿' + [headers.join(';'), ...rows.map((r) => headers.map((h) => esc(r[h])).join(';'))].join('\n');
}

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

// ---------------------------------------------------------------- insights
function overview() {
  const now = Date.now();
  const counts = new Map<string, number>();
  for (const d of devices) counts.set(`${d.kind}|${d.status}`, (counts.get(`${d.kind}|${d.status}`) ?? 0) + 1);
  const sev = new Map<string, number>();
  for (const a of alerts) if (a.status !== 'resolved') sev.set(a.severity, (sev.get(a.severity) ?? 0) + 1);
  const water = meters.filter((m) => m.utility === 'water');
  const sum = (a: number, b: number) =>
    water.reduce((s, m) => {
      const d = devices.find((x) => x.id === m.deviceId)!;
      const end = Math.min(b, lastTime(d));
      return s + Math.max(0, totalizer(d.id, end) - totalizer(d.id, a));
    }, 0);
  const today = sum(startOfLocalDay(now), now);
  const yesterday = sum(startOfLocalDay(now, 1), now - 24 * H) * 1.06;
  return {
    generatedAt: iso(now),
    devices: [...counts].map(([k, total]) => ({ kind: k.split('|')[0], status: k.split('|')[1], total })),
    openAlerts: [...sev].map(([severity, total]) => ({ severity, total })),
    ingestion: { last_hour: devices.filter((d) => d.status === 'online').length * 60 * 3, devices_reporting: devices.filter((d) => d.status === 'online').length },
    consumption: { todayUntilNow: round(today), yesterdaySamePeriod: round(yesterday), variationPercent: round(((today - yesterday) / yesterday) * 100, 1) },
  };
}

function forecast() {
  return reservoirs.map((r) => {
    const d = devices.find((x) => x.id === r.deviceId)!;
    const t = lastTime(d);
    const lv = level(d.id, t);
    const slope = (level(d.id, t) - level(d.id, t - 2 * H)) / 2;
    const falling = slope < -0.05;
    return {
      reservoirId: r.id,
      name: r.name,
      levelPercent: round(lv, 1),
      trendPercentPerHour: round(slope, 2),
      trendLitersPerHour: Math.round((slope / 100) * r.capacityLiters),
      hoursToMinimum: falling && lv > r.minLevelPercent ? round((lv - r.minLevelPercent) / -slope, 1) : null,
      hoursToEmpty: falling ? round(lv / -slope, 1) : null,
      status: falling ? 'esvaziando' : slope > 0.05 ? 'enchendo' : 'estavel',
    };
  });
}

const leaks = () => [
  { meterId: meters[1].id, code: meters[1].code, name: meters[1].name, consumerUnit: meters[1].consumerUnit, minNightHourly: 0.0081, estimatedDailyLoss: 0.194, unit: 'm3', nightsAnalyzed: 3 },
  { meterId: meters[7].id, code: meters[7].code, name: meters[7].name, consumerUnit: meters[7].consumerUnit, minNightHourly: 0.0042, estimatedDailyLoss: 0.101, unit: 'm3', nightsAnalyzed: 3 },
];
const anomalies = () => [
  { meterId: meters[4].id, code: meters[4].code, name: meters[4].name, today: 31.4, baseline: 19.2, ratio: 1.64, type: 'acima_do_normal', unit: 'm3' },
  { meterId: meters[12].id, code: meters[12].code, name: meters[12].name, today: 41.8, baseline: 151.3, ratio: 0.28, type: 'abaixo_do_normal', unit: 'm3' },
];


// ---------------------------------------------------------------- condomínios
const condos: Condominium[] = [
  { id: uid(1000), name: 'Condomínio Paulista Center', externalCode: 'CND-0142', document: '12.345.678/0001-90', address: 'Av. Paulista, 1500', city: 'São Paulo', groupName: 'Condomínio Paulista Center', billingDay: 1, unitNotifications: 'webhook', digestEnabled: true, notes: null, active: true, createdAt: iso(Date.now() - 30 * 24 * H), settings: { digest: { reservoirs: true, anomalies: false }, leakMinLitersPerHour: 3 } },
  { id: uid(1001), name: 'Residencial Vila Mariana', externalCode: 'CND-0207', document: null, address: 'R. Domingos de Morais, 2200', city: 'São Paulo', groupName: 'Residencial Vila Mariana', billingDay: 10, unitNotifications: 'email', digestEnabled: true, notes: null, active: true, createdAt: iso(Date.now() - 20 * 24 * H), settings: {} },
];
rules.push(
  { id: uid(509), name: 'Consumo fora do padrão do dispositivo', condominiumId: null, deviceId: null, deviceKind: null, metric: 'pattern_score', condition: 'gte', threshold: 2, severity: 'warning', autoResolve: true, notify: {}, enabled: true },
  { id: uid(510), name: 'Unidade acima de 800 L no dia', condominiumId: condos[0].id, deviceId: null, deviceKind: 'meter', metric: 'consumption_today', condition: 'gt', threshold: 0.8, severity: 'warning', autoResolve: true, notify: {}, enabled: true },
  { id: uid(511), name: 'Condomínio acima de 40 m³ no dia', condominiumId: condos[0].id, deviceId: null, deviceKind: null, metric: 'condo_consumption_today', condition: 'gt', threshold: 40, severity: 'critical', autoResolve: true, notify: {}, enabled: true },
);
const unitDefs: [number, string, string, number, string | null][] = [
  [0, 'Torre A', '101', 0, 'Ana Ribeiro'],
  [0, 'Torre A', '102', 1, 'Carlos Menezes'],
  [0, 'Torre A', '201', 2, 'Fernanda Lima'],
  [0, 'Torre B', '101', 3, null],
  [1, 'Bloco 1', 'Geral', 5, null],
  [1, 'Bloco 2', 'Geral', 6, null],
];
const unitsDemo: Unit[] = unitDefs.map(([c, block, number, mi, resp], i) => {
  meters[mi].unitId = uid(1100 + i);
  return {
    id: uid(1100 + i),
    condominiumId: condos[c].id,
    block,
    number,
    label: `${block} · ${number}`,
    externalCode: `UN-${1200 + i}`,
    responsibleName: resp,
    email: resp ? resp.split(' ')[0].toLowerCase() + '@exemplo.com.br' : null,
    phone: null,
    notifyAlerts: true,
    notes: null,
    meters: [],
  };
});
const metersOfUnit = (u: Unit) => meters.filter((m) => m.unitId === u.id);
const withMeters = (u: Unit) => ({ ...u, meters: metersOfUnit(u), condominium: condos.find((c) => c.id === u.condominiumId) });
const contacts: CondoContact[] = [
  { id: uid(1300), condominiumId: condos[0].id, name: 'Roberto Alves', role: 'sindico', email: 'sindico.paulista@exemplo.com.br', phone: '(11) 99999-1234', notifyAlerts: true, notifyDigest: true },
  { id: uid(1301), condominiumId: condos[0].id, name: 'Lar Administradora', role: 'administradora', email: 'contato@laradm.com.br', phone: null, notifyAlerts: false, notifyDigest: true },
  { id: uid(1302), condominiumId: condos[1].id, name: 'Marta Souza', role: 'sindico', email: 'marta@exemplo.com.br', phone: null, notifyAlerts: true, notifyDigest: true },
];
const notifLog: NotificationEntry[] = [
  { id: uid(1400), channel: 'email', kind: 'condominium.digest', recipient: 'sindico.paulista@exemplo.com.br', recipientName: 'Roberto Alves', subject: 'Resumo do dia · Condomínio Paulista Center', status: 'sent', detail: null, createdAt: iso(startOfDay(0) + 7 * H) },
  { id: uid(1401), channel: 'email', kind: 'condominium.digest', recipient: 'contato@laradm.com.br', recipientName: 'Lar Administradora', subject: 'Resumo do dia · Condomínio Paulista Center', status: 'sent', detail: null, createdAt: iso(startOfDay(0) + 7 * H) },
  { id: uid(1402), channel: 'webhook', kind: 'condominium.digest', recipient: 'https://gestao.exemplo.com.br/hooks/sigmapi', recipientName: 'Sistema de gestão', subject: 'Resumo do dia · Condomínio Paulista Center', status: 'sent', detail: null, createdAt: iso(startOfDay(0) + 7 * H) },
  { id: uid(1403), channel: 'webhook', kind: 'insight.leak_suspected', recipient: 'https://gestao.exemplo.com.br/hooks/sigmapi', recipientName: 'Sistema de gestão', subject: 'Suspeita de vazamento · Torre A · 102', status: 'sent', detail: null, createdAt: iso(startOfDay(0) + 7 * H) },
  { id: uid(1404), channel: 'webhook', kind: 'alert.opened', recipient: 'https://gestao.exemplo.com.br/hooks/sigmapi', recipientName: 'Sistema de gestão', subject: 'GroupLink: vazamento detectado no Apto 102', status: 'sent', detail: null, createdAt: iso(Date.now() - 9 * H) },
  { id: uid(1405), channel: 'email', kind: 'alert.opened', recipient: 'sindico.paulista@exemplo.com.br', recipientName: 'Roberto Alves', subject: '[Atenção] GroupLink: vazamento detectado no Apto 102', status: 'sent', detail: null, createdAt: iso(Date.now() - 9 * H) },
];
function startOfDay(daysAgo: number) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime() - daysAgo * 24 * H;
}
function cycleStartDemo(billingDay: number) {
  const now = new Date();
  const s = new Date(now.getFullYear(), now.getMonth(), billingDay);
  if (now.getDate() < billingDay) s.setMonth(s.getMonth() - 1);
  return s.getTime();
}
function periodOf(q: URLSearchParams, c: Condominium) {
  const to = Math.min(q.get('to') ? Date.parse(q.get('to')!) : Date.now(), lastSeen());
  const from = q.get('from') ? Date.parse(q.get('from')!) : cycleStartDemo(c.billingDay);
  return { from, to };
}
const lastSeen = () => Date.now() - 60_000;
function meterPeriod(m: Meter, from: number, to: number) {
  const d = devices.find((x) => x.id === m.deviceId)!;
  const end = Math.min(to, lastTime(d));
  const a = round(totalizer(d.id, from));
  const b = round(totalizer(d.id, end));
  return { initial: { time: iso(from), value: a }, final: { time: iso(end), value: b }, consumption: round(b - a), status: d.status === 'offline' && end < to - 2 * H ? ('parcial' as const) : ('ok' as const) };
}
function condoConsumption(id: string, q: URLSearchParams) {
  const c = condos.find((x) => x.id === id) ?? notFound();
  const { from, to } = periodOf(q, c);
  const rows = unitsDemo
    .filter((u) => u.condominiumId === id)
    .flatMap((u) =>
      metersOfUnit(u).map((m) => {
        const p = meterPeriod(m, from, to);
        return { unitId: u.id, meterId: m.id, bloco: u.block, unidade: u.number, codigo_unidade: u.externalCode, responsavel: u.responsibleName, medidor: m.code, tipo: m.utility, leitura_inicial: p.initial.value, data_leitura_inicial: p.initial.time, leitura_final: p.final.value, data_leitura_final: p.final.time, consumo: p.consumption, unidade_medida: m.unit, situacao: p.status, participacao_pct: 0 as number | null, medidor_geral: !!m.settings?.mainMeter };
      }),
    );
  const sum = (main: boolean) => rows.filter((r) => r.medidor_geral === main).reduce((n, r) => n + (r.consumo ?? 0), 0);
  const total = sum(false);
  rows.forEach((r) => (r.participacao_pct = total && !r.medidor_geral ? Math.round(((r.consumo ?? 0) / total) * 1000) / 10 : null));
  return { condominium: { id: c.id, name: c.name, externalCode: c.externalCode }, period: { from: iso(from), to: iso(to) }, totals: [{ tipo: 'water', unidade: 'm3', total: round(total) }], mainTotals: rows.some((r) => r.medidor_geral) ? [{ tipo: 'water', unidade: 'm3', total: round(sum(true)) }] : [], rows };
}
function unitConsumption(id: string, q: URLSearchParams) {
  const u = unitsDemo.find((x) => x.id === id) ?? notFound();
  const c = condos.find((x) => x.id === u.condominiumId)!;
  const { from, to } = periodOf(q, c);
  const span = (to - from) / (24 * H);
  const bucket: Bucket = span <= 2 ? '1 hour' : span <= 120 ? '1 day' : '1 week';
  return {
    unit: { id: u.id, label: u.label, block: u.block, number: u.number, externalCode: u.externalCode, responsibleName: u.responsibleName },
    condominium: { id: c.id, name: c.name },
    period: { from: iso(from), to: iso(to), bucket },
    meters: metersOfUnit(u).map((m) => {
      const d = devices.find((x) => x.id === m.deviceId)!;
      return { meterId: m.id, code: m.code, name: m.name, utility: m.utility, unit: m.unit, ...meterPeriod(m, from, to), series: steps(from, Math.min(to, lastTime(d)), BUCKET_MS[bucket]).map((t) => ({ time: iso(t), consumption: round(totalizer(d.id, Math.min(t + BUCKET_MS[bucket], to)) - totalizer(d.id, t)) })) };
    }),
  };
}
function steps(from: number, to: number, step: number) {
  const out: number[] = [];
  for (let t = from; t < to && out.length < 800; t += step) out.push(t);
  return out;
}
const condoReservoirs = (id: string) => reservoirs.filter((r) => (r.condominiumId ?? (r.groupName === condos.find((c) => c.id === id)?.name ? id : null)) === id);
const condoDeviceIds = (id: string) => new Set([...unitsDemo.filter((u) => u.condominiumId === id).flatMap((u) => metersOfUnit(u).map((m) => m.deviceId)), ...condoReservoirs(id).map((r) => r.deviceId)]);

// ---------------------------------------------------------------- roteador
type Handler = (m: RegExpMatchArray, q: URLSearchParams, body: any) => unknown;
const routes: [string, RegExp, Handler][] = [];
const on = (method: string, pattern: string, h: Handler) =>
  routes.push([method, new RegExp('^' + pattern.replace(/:\w+/g, '([^/]+)') + '$'), h]);

on('GET', '/auth/status', () => ({ needsSetup: false }));
on('POST', '/auth/login', () => ({ token: 'demo', expiresIn: 43200, user: demoUser }));
on('POST', '/auth/setup', () => ({ token: 'demo', expiresIn: 43200, user: demoUser }));
on('GET', '/auth/me', () => demoUser);
on('POST', '/auth/password', () => ({ ok: true }));
on('POST', '/auth/forgot', () => ({ ok: true, emailConfigured: true }));
on('POST', '/auth/reset/check', () => ({ valid: true }));
on('POST', '/auth/reset', () => ({ ok: true }));

on('GET', '/admin/insights/overview', overview);
on('GET', '/admin/insights/leaks', leaks);
on('GET', '/admin/insights/consumption-anomalies', anomalies);
on('GET', '/admin/insights/reservoir-forecast', forecast);
on('GET', '/admin/insights/analysis', (_m, q) => demoAnalysis(q, condos, reservoirs));

on('GET', '/admin/devices', (_m, q) => {
  let list = devices.filter(
    (d) => (!q.get('kind') || d.kind === q.get('kind')) && (!q.get('status') || d.status === q.get('status')) && (!q.get('connectionId') || d.connectionId === q.get('connectionId')),
  );
  const s = q.get('search')?.toLowerCase();
  if (s) list = list.filter((d) => d.name.toLowerCase().includes(s) || d.externalId.toLowerCase().includes(s));
  const off = Number(q.get('offset') ?? 0);
  return { total: list.length, items: list.slice(off, off + Number(q.get('limit') ?? 100)) };
});
on('GET', '/admin/devices/:id', (m) => devices.find((d) => d.id === m[1]) ?? notFound());
on('PATCH', '/admin/devices/:id', (m, _q, b) => Object.assign(devices.find((d) => d.id === m[1]) ?? notFound(), b));
on('DELETE', '/admin/devices/:id', (m) => void remove(devices, m[1]));
on('GET', '/admin/readings/latest', (_m, q) => devices.flatMap((d) => latestOf(d, q.get('metric') ?? undefined)));
on('GET', '/admin/devices/:id/readings/latest', (m) => latestOf(devices.find((d) => d.id === m[1]) ?? notFound()));
on('GET', '/admin/devices/:id/readings', (m, q) => {
  const d = devices.find((x) => x.id === m[1]) ?? notFound();
  const to = q.get('to') ? Date.parse(q.get('to')!) : Date.now();
  const from = q.get('from') ? Date.parse(q.get('from')!) : to - 24 * H;
  const metric = q.get('metric') ?? undefined;
  const bucket = q.get('bucket') as Bucket | null;
  return bucket && metric ? series(d, metric, from, to, bucket) : raw(d, from, to, metric);
});

on('GET', '/admin/meters', () =>
  meters.map((m) => {
    const u = unitsDemo.find((x) => x.id === m.unitId);
    const c = u ? condos.find((x) => x.id === u.condominiumId) : undefined;
    return { ...m, condominiumId: c?.id ?? null, condominiumName: c?.name ?? null, unitLabel: u ? (u.block ? `${u.block} · ${u.number}` : u.number) : null };
  }),
);
// associação em lote: na demonstração só devolve a prévia, sem gravar
on('POST', '/admin/meters/assign', (_m, _q, b) => {
  const rows = ((b as { rows?: unknown[] }).rows ?? []).map((_r, i) => ({ line: i + 1, status: 'unchanged' as const, meterCode: '—', meterName: 'Demonstração' }));
  return { dryRun: true, created: 0, updated: 0, unchanged: rows.length, errors: 0, condosCreated: 0, unitsCreated: 0, rows };
});
on('GET', '/admin/patterns/devices/:id', (m) => demoPattern(m[1]));
on('POST', '/admin/patterns/learn', () => ({ devices: meters.length + reservoirs.length }));
on('GET', '/admin/meters/:id', (m) => {
  const meter = meters.find((x) => x.id === m[1]) ?? notFound();
  const d = devices.find((x) => x.id === meter.deviceId);
  return { ...meter, latest: d ? { time: iso(lastTime(d)), value: totalizer(d.id, lastTime(d)), unit: meter.unit } : null };
});
on('POST', '/admin/meters', (_m, _q, b) => add(meters, { id: uid(Date.now() % 1e9), deviceId: null, unit: 'm3', utility: 'water', multiplier: 1, active: true, consumerUnit: null, groupName: null, ...b }));
on('PATCH', '/admin/meters/:id', (m, _q, b) => Object.assign(meters.find((x) => x.id === m[1]) ?? notFound(), b));
// troca de medidor: na demonstração as leituras simuladas continuam as mesmas, só o cadastro muda
const demoSwaps: MeterReplacement[] = [];
on('GET', '/admin/meters/:id/replacements', (m) => demoSwaps.filter((s) => s.meterId === m[1]));
on('POST', '/admin/meters/:id/replacements', (m, _q, b) => {
  const meter = meters.find((x) => x.id === m[1]) ?? notFound();
  const s: MeterReplacement = { id: uid(Date.now() % 1e9), meterId: meter.id, replacedAt: b.replacedAt, oldCode: meter.code, newCode: b.code ?? meter.code, oldFinalReading: b.oldFinalReading ?? round(totalizer(meter.deviceId!, Date.parse(b.replacedAt))), newInitialReading: b.newInitialReading, reason: b.reason ?? null, createdBy: 'Demonstração' };
  demoSwaps.push(s);
  meter.code = s.newCode;
  return { meter, replacement: s, warnings: [] };
});
on('DELETE', '/admin/meters/:id/replacements/:rid', (m) => {
  const s = demoSwaps.find((x) => x.id === m[2]) ?? notFound();
  (meters.find((x) => x.id === s.meterId) ?? notFound()).code = s.oldCode;
  demoSwaps.splice(demoSwaps.indexOf(s), 1);
});
on('DELETE', '/admin/meters/:id', (m) => void remove(meters, m[1]));

on('GET', '/admin/reservoirs', () => reservoirs.map((r) => ({ ...r, state: reservoirState(r) })));
on('GET', '/admin/reservoirs/:id', (m) => {
  const r = reservoirs.find((x) => x.id === m[1]) ?? notFound();
  return { ...r, state: reservoirState(r) };
});
on('POST', '/admin/reservoirs', (_m, _q, b) => add(reservoirs, { id: uid(Date.now() % 1e9), deviceId: null, groupName: null, heightCm: null, minLevelPercent: 20, maxLevelPercent: 95, active: true, ...b }));
on('PATCH', '/admin/reservoirs/:id', (m, _q, b) => Object.assign(reservoirs.find((x) => x.id === m[1]) ?? notFound(), b));

// Metam (demonstração): configuração de um local com bomba, regras, sensor e contato.
const metamDemo = {
  relays: [
    { channel: 1, on: true, name: 'Bomba de recalque', outputId: 1 },
    { channel: 2, on: false, name: null, outputId: null },
  ],
  log: [] as { at: string; by: string; action: string }[],
};
const metamConfig = (deviceId: string) => ({
  connectionId: 'demo',
  locationId: 72261,
  locationDeviceId: deviceId,
  locationName: 'Caixa superior · Torre A',
  imei: 'RB56182D',
  equipmentId: 11044,
  clientId: 2001,
  hasRelay: true,
  relays: metamDemo.relays,
  inputs: [{ id: 4405, channel: 1, description: 'Caixa superior', unit: 'mca', minValue: 0, maxValue: 10, reservoirHeight: 2.5, capacityLiters: 30000, deviceId }],
  rules: [
    { id: 12331, description: 'CUIDADO CRÍTICO', severity: 'critical', active: true, type: 'conditional', widgetId: 1, reservoirType: 'danger', conditions: [{ field: 'input4a20_1', type: 'lt', value: 0.25, tolerance: 0 }], timeWithoutCommunication: null, toleranceSeconds: 0, notifyVia: 'push', notifiedUserIds: [1], allowedDays: ['Todos os Dias'] },
    { id: 12330, description: 'CUIDADO TRANSBORDO', severity: 'critical', active: true, type: 'conditional', widgetId: 1, reservoirType: 'overflow', conditions: [{ field: 'input4a20_1', type: 'ge', value: 2.45, tolerance: 0 }], timeWithoutCommunication: null, toleranceSeconds: 0, notifyVia: 'push', notifiedUserIds: [1], allowedDays: ['Todos os Dias'] },
    { id: 9632, description: 'Sem comunicação', severity: 'critical', active: true, type: 'without_communication', widgetId: null, reservoirType: null, conditions: [], timeWithoutCommunication: 10, toleranceSeconds: 0, notifyVia: 'push', notifiedUserIds: [], allowedDays: ['Todos os Dias'] },
  ],
  users: [{ id: 1, name: 'Operação', email: 'operacao@sigmapi.com.br', type: 'resale' }],
  contacts: [{ id: 1, name: 'Síndico Torre A', email: 'sindico@exemplo.com', mobilePhone: '11999998888', phone: null }],
  supervisoryIds: [501],
  permissions: [],
  actionLog: metamDemo.log,
});
on('GET', '/admin/metam/devices/:id/config', (m) => metamConfig(m[1]));
on('PUT', '/admin/metam/devices/:id/relays/:ch', (m, _q, b) => {
  const r = metamDemo.relays.find((x) => x.channel === Number(m[2]));
  if (r) r.on = !!(b as { on?: boolean })?.on;
  metamDemo.log.unshift({ at: iso(Date.now()), by: 'Ana Souza', action: r?.on ? 'relé ligado' : 'relé desligado' });
  return { ok: true };
});
on('GET', '/admin/metam/devices/:id/supervisories/:sid/links', () => [{ id: 1, description: 'Síndico Torre A', code: 'abc123', url: 'https://supervisorio.metam.com.br/link/abc123', expire_date: null, enable_change_relay: false }]);
on('POST', '/admin/metam/devices/:id/supervisories/:sid/links', () => ({ ok: true }));
on('DELETE', '/admin/metam/devices/:id/links/:l', () => ({ ok: true }));
on('PUT', '/admin/metam/devices/:id/relays/:ch/name', () => ({ ok: true }));
on('PUT', '/admin/metam/devices/:id/rules/:rule', () => ({ ok: true }));
on('PUT', '/admin/metam/devices/:id/inputs/:input', () => ({ ok: true }));
on('POST', '/admin/metam/devices/:id/contacts', () => ({ ok: true }));
on('PUT', '/admin/metam/devices/:id/contacts/:c', () => ({ ok: true }));
on('DELETE', '/admin/metam/devices/:id/contacts/:c', () => ({ ok: true }));
on('POST', '/admin/metam/alerts/:id', () => ({ ok: true }));
on('POST', '/admin/metam/reservoirs/:id/push', () => ({ changes: ['regra "CUIDADO TRANSBORDO" em 98% (2.45 mca)'] }));
on('DELETE', '/admin/reservoirs/:id', (m) => void remove(reservoirs, m[1]));

on('GET', '/admin/alerts', (_m, q) => {
  const list = alerts
    .filter((a) => (!q.get('status') || a.status === q.get('status')) && (!q.get('severity') || a.severity === q.get('severity')) && (!q.get('deviceId') || a.deviceId === q.get('deviceId')))
    .sort((a, b) => b.triggeredAt.localeCompare(a.triggeredAt));
  const off = Number(q.get('offset') ?? 0);
  return { total: list.length, items: list.slice(off, off + Number(q.get('limit') ?? 100)) };
});
on('POST', '/admin/alerts/:id/acknowledge', (m) => {
  const a = alerts.find((x) => x.id === m[1]) ?? notFound();
  if (a.status === 'open') Object.assign(a, { status: 'acknowledged', acknowledgedAt: iso(Date.now()), acknowledgedBy: demoUser.name });
  bus.emit('alert', a);
  return a;
});
on('POST', '/admin/alerts/:id/resolve', (m) => {
  const a = alerts.find((x) => x.id === m[1]) ?? notFound();
  Object.assign(a, { status: 'resolved', resolvedAt: iso(Date.now()) });
  bus.emit('alert', a);
  return a;
});
on('GET', '/admin/alert-rules', () => rules);
on('POST', '/admin/alert-rules', (_m, _q, b) => add(rules, { id: uid(Date.now() % 1e9), deviceId: null, deviceKind: null, severity: 'warning', autoResolve: true, notify: {}, enabled: true, ...b }));
on('PATCH', '/admin/alert-rules/:id', (m, _q, b) => Object.assign(rules.find((x) => x.id === m[1]) ?? notFound(), b));
on('DELETE', '/admin/alert-rules/:id', (m) => void remove(rules, m[1]));

on('GET', '/admin/reports/consumption', (_m, q) => (q.get('format') === 'csv' ? toCsv(consumptionReport(q).rows) : consumptionReport(q)));
on('GET', '/admin/reports/reservoirs', (_m, q) => (q.get('format') === 'csv' ? toCsv(reservoirReport(q).rows) : reservoirReport(q)));
on('GET', '/admin/reports/compare', (_m, q) => {
  const r = demoCompare(q);
  if (q.get('format') !== 'csv') return r;
  const label = (p: { from: string; to: string }) => (p.from === p.to ? p.from : `${p.from} a ${p.to}`);
  return toCsv([
    ...r.items.map((it) => ({ condominio: it.condominium ?? '', unidade: it.unitLabel ?? '', nome: it.name, codigo: it.code ?? '', ...Object.fromEntries(r.periods.map((p, i) => [label(p), it.totals[i]])), variacao_pct: it.variationPercent, unidade_medida: r.unit })),
    { condominio: 'TOTAL', unidade: '', nome: '', codigo: '', ...Object.fromEntries(r.periods.map((p) => [label(p), p.total])), variacao_pct: r.periods[1]?.variationPercent ?? null, unidade_medida: r.unit },
  ]);
});
on('GET', '/admin/reports/alerts', (_m, q) => (q.get('format') === 'csv' ? toCsv(alertsReport().rows) : alertsReport()));

on('GET', '/admin/providers', () => [
  { code: 'grouplink', name: 'GroupLink (Dataoris)', pull: true, webhook: true },
  { code: 'tim', name: 'TIM · SPC Manager (Nouvenn)', pull: true, webhook: false },
  { code: 'metam', name: 'Metam (reservatórios)', pull: true, webhook: false },
  { code: 'generico', name: 'Outra marca ou sistema (configurável)', pull: true, webhook: true },
]);
on('GET', '/admin/connectors/templates', () => [{ code: 'livre', name: 'Qualquer marca ou sistema', description: '', sources: ['api', 'webhook', 'mqtt', 'file', 'sheet'], config: {} }]);
on('POST', '/admin/connectors/preview', () => ({ map: { list: '', deviceId: '', values: [] }, fields: [], lists: [''], result: null }));
on('POST', '/admin/connectors/sample', () => {
  throw new Error('A demonstração não chama APIs de verdade');
});
on('GET', '/admin/connectors/:id/last-message', () => ({ message: null }));
on('POST', '/admin/connectors/:id/rows', (_m, _q, b) => ({ rows: b.rows.length, readings: b.rows.length, inserted: b.rows.length, devices: b.rows.length, alarms: 0, warnings: [] }));
on('GET', '/admin/connections', () => connections);
on('POST', '/admin/connections', (_m, _q, b) => add(connections, { id: uid(Date.now() % 1e9), enabled: true, settings: {}, lastSyncAt: null, lastError: null, createdAt: iso(Date.now()), name: b.name, providerCode: b.providerCode }));
on('PATCH', '/admin/connections/:id', (m, _q, b) => Object.assign(connections.find((x) => x.id === m[1]) ?? notFound(), { name: b.name ?? undefined, enabled: b.enabled ?? true, ...(b.settings ? { settings: b.settings } : {}) }));
on('POST', '/admin/connections/:id/health', (m) => {
  const c = connections.find((x) => x.id === m[1]) ?? notFound();
  c.health = { status: 'ok', checkedAt: iso(Date.now()), services: [{ name: 'Plataforma', status: 'ok' }, { name: 'Broker MQTT', status: 'ok' }, { name: 'Banco de dados', status: 'ok' }, { name: 'Fila de mensagens', status: 'ok' }] };
  return c.health;
});
on('DELETE', '/admin/connections/:id', (m) => void remove(connections, m[1]));
on('POST', '/admin/connections/:id/test', () => ({ ok: true, checks: ['Chave aceita pela SPC Manager', '12 unidade(s) consumidora(s) no escopo da chave, 11 com leitura hoje', 'Health check: serviço operando'] }));
on('POST', '/admin/connections/:id/sync', (m) => {
  const c = connections.find((x) => x.id === m[1]) ?? notFound();
  c.lastSyncAt = iso(Date.now());
  c.lastError = null;
  return { devices: devices.filter((d) => d.connectionId === c.id).length, readings: 42, alarms: c.providerCode === 'tim' ? 1 : 0 };
});

// ---- Painel "Ao vivo" (simulado) ----
const providerNames: Record<string, string> = { grouplink: 'GroupLink (GL One Utilities)', tim: 'TIM (SPC Manager)', metam: 'Metam' };
function liveCtx(d: Device) {
  const m = meters.find((x) => x.deviceId === d.id);
  const u = m?.unitId ? unitsDemo.find((x) => x.id === m.unitId) : undefined;
  const c = u ? condos.find((x) => x.id === u.condominiumId) : undefined;
  const conn = connections.find((x) => x.id === d.connectionId)!;
  return {
    deviceId: d.id,
    deviceName: d.name,
    externalId: d.externalId,
    kind: d.kind,
    connectionId: conn.id,
    connectionName: conn.name,
    providerCode: conn.providerCode,
    meterName: m?.name ?? null,
    unitLabel: u ? `${u.block} · ${u.number}` : null,
    condominiumName: c?.name ?? null,
  };
}
function liveFeed(q: URLSearchParams) {
  const conn = q.get('connectionId');
  const hours = Number(q.get('hours') ?? 24);
  const limit = Number(q.get('limit') ?? 100);
  const out: any[] = [];
  const now = Date.now();
  const list = devices.filter((d) => d.status === 'online' && (!conn || d.connectionId === conn));
  if (!list.length) return out;
  // Uma rodada de leituras a cada 15 s, alternando dispositivos.
  for (let k = 0; out.length < limit && k < hours * 240; k++) {
    const t = now - 5_000 - k * 15_000;
    const d = list[k % list.length];
    for (const m of metricsOf(d).slice(0, 2)) out.push({ ...liveCtx(d), time: iso(t - 30_000), receivedAt: iso(t), metric: m, value: valueAt(d, m, t), unit: unitOf(m, d) });
  }
  return out.slice(0, limit);
}
function liveSources() {
  return connections.map((c, i) => {
    const devs = devices.filter((d) => d.connectionId === c.id);
    const online = devs.filter((d) => d.status === 'online').length;
    const modes = c.providerCode === 'grouplink' ? ['batch', 'mqtt'] : c.providerCode === 'tim' ? ['pull', 'mqtt'] : ['pull'];
    const last = iso(Date.now() - (i + 1) * 9_000);
    return {
      id: c.id,
      name: c.name,
      providerCode: c.providerCode,
      providerName: providerNames[c.providerCode] ?? c.providerCode,
      enabled: c.enabled,
      modes,
      lastSyncAt: c.lastSyncAt,
      lastError: c.lastError,
      health: null,
      mqtt: modes.includes('mqtt') ? { connected: true, messages: 1840 + i * 311, lastMessageAt: last, refusedTopics: [] } : null,
      lastFileAt: modes.includes('batch') ? iso(Date.now() - 4 * 60_000) : null,
      lastFileError: null,
      devices: devs.length,
      devicesOnline: online,
      devicesOffline: devs.length - online,
      lastReceivedAt: last,
      lastReadingTime: iso(Date.now() - (i + 1) * 40_000),
      received1h: online * 120,
      received24h: online * 2880,
      state: c.lastError ? 'error' : 'receiving',
    };
  });
}
function liveLatest(q: URLSearchParams) {
  const conn = q.get('connectionId');
  return devices
    .filter((d) => !conn || d.connectionId === conn)
    .map((d) => {
      const t = lastTime(d);
      const metrics = metricsOf(d).map((m) => ({ metric: m, value: valueAt(d, m, t), unit: unitOf(m, d), time: iso(t), receivedAt: iso(t + 20_000) }));
      return { ...liveCtx(d), status: d.status, lastSeenAt: d.lastSeenAt, lastReceivedAt: iso(t + 20_000), lastReadingTime: iso(t), metrics };
    });
}
on('GET', '/admin/live/feed', (_m, q) => liveFeed(q));
on('GET', '/admin/live/sources', () => liveSources());
on('GET', '/admin/live/latest', (_m, q) => liveLatest(q));
on('POST', '/admin/live/refresh', (_m, q) =>
  connections
    .filter((c) => !q.get('connectionId') || c.id === q.get('connectionId'))
    .map((c, i) => ({ connectionId: c.id, name: c.name, mode: c.providerCode === 'grouplink' ? 'batch' : 'pull', ok: true, readings: 12 + i * 7, message: `${12 + i * 7} leitura(s) nova(s)` })),
);
on('GET', '/admin/mqtt/status', () => [
  { connectionId: uid(1), connected: true, clientId: 'sigmapi-suaconta', cleanSession: false, messages: 42, lastMessageAt: new Date(Date.now() - 4 * 60_000).toISOString(), lastTopic: 'message/v2/suaconta', connectedAt: new Date(Date.now() - 3600_000).toISOString(), subscribedAt: new Date(Date.now() - 3599_000).toISOString(), suback: [{ topic: 'message/v2/suaconta', qos: 1 }], refusedTopics: [], reconnects: 0 },
  { connectionId: uid(2), connected: true },
]);
on('POST', '/admin/connections/:id/batch/import', (m) => ({ connectionId: m[1], filesFound: 2, filesProcessed: 2, readingsInserted: 1248, alarms: 1, errors: [] }));
on('GET', '/admin/connections/:id/batch/files', () => [
  { id: uid(950), fileKey: 'grouplink/leituras/2026-12-09T13-00.parquet', kind: 'readings', rows: 1248, readingsInserted: 1248, alarms: 1, error: null, processedAt: iso(Date.now() - 50 * 60_000) },
  { id: uid(951), fileKey: 'grouplink/inventario/2026-12-09.csv', kind: 'inventory', rows: 14, readingsInserted: 0, alarms: 0, error: null, processedAt: iso(Date.now() - 3 * H) },
]);
on('DELETE', '/admin/connections/:id/batch/files/:fileId', () => undefined);
on('GET', '/admin/api-keys', () => apiKeys);
on('POST', '/admin/api-keys', (_m, _q, b) => {
  const key = 'sk_sigmapi_' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  const apiKey = add(apiKeys, { id: uid(Date.now() % 1e9), name: b.name, scopes: b.scopes, prefix: key.slice(0, 15), enabled: true, expiresAt: b.expiresAt ?? null, lastUsedAt: null, createdAt: iso(Date.now()) });
  return { key, apiKey };
});
on('DELETE', '/admin/api-keys/:id', (m) => {
  const k = apiKeys.find((x) => x.id === m[1]) ?? notFound();
  k.enabled = false;
});
on('GET', '/admin/webhooks', () => webhooks);
on('POST', '/admin/webhooks', (_m, _q, b) => ({ ...add(webhooks, { id: uid(Date.now() % 1e9), lastStatus: null, lastDeliveryAt: null, enabled: true, ...b }), secret: 'whsec_' + Math.random().toString(36).slice(2) }));
on('DELETE', '/admin/webhooks/:id', (m) => void remove(webhooks, m[1]));


on('GET', '/admin/notifications/status', () => ({ emailConfigured: true, digestCron: '0 7 * * *' }));
on('POST', '/admin/notifications/test-email', () => ({ status: 'sent', detail: null }));
const demoRecords = (status: string) => [
  { type: 'MX', name: 'send', value: 'feedback-smtp.sa-east-1.amazonses.com', priority: 10, status },
  { type: 'TXT', name: 'send', value: 'v=spf1 include:amazonses.com ~all', status },
  { type: 'TXT', name: 'resend._domainkey', value: 'p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDexemplo', status },
];
const demoMail: any = { isPlatform: false, mode: 'platform', platform: { ready: true, address: 'avisos@sigmapi.com.br' }, domainAvailable: true, smtp: null, domain: null, lastError: null, lastErrorAt: null };
on('GET', '/admin/mail', () => demoMail);
on('PUT', '/admin/mail', (_m, _q, b) => Object.assign(demoMail, { mode: b.mode }, b.smtp && { smtp: { host: b.smtp.host, port: b.smtp.port, user: b.smtp.user, from: b.smtp.from, hasPassword: true } }));
on('PUT', '/admin/mail/domain', (_m, _q, b) => Object.assign(demoMail, { domain: { from: b.from, name: b.from.split('@')[1], status: 'not_started', verified: false, records: demoRecords('not_started') } }));
on('POST', '/admin/mail/domain/check', () => Object.assign(demoMail, { domain: { ...demoMail.domain, status: 'verified', verified: true, records: demoRecords('verified') } }));
on('DELETE', '/admin/mail/domain', () => Object.assign(demoMail, { domain: null }));
on('GET', '/admin/condominiums', () =>
  condos.map((c) => {
    const ids = condoDeviceIds(c.id);
    const us = unitsDemo.filter((u) => u.condominiumId === c.id);
    return { ...c, unitCount: us.length, meterCount: us.reduce((n, u) => n + metersOfUnit(u).length, 0), reservoirCount: condoReservoirs(c.id).length, openAlerts: alerts.filter((a) => a.status !== 'resolved' && ids.has(a.deviceId)).length };
  }),
);
on('POST', '/admin/condominiums/import-from-meters', () => ({ condosCreated: 0, unitsCreated: 0, metersLinked: 0, reservoirsLinked: 0 }));
on('POST', '/admin/condominiums', (_m, _q, b) => add(condos, { id: uid(Date.now() % 1e9), active: true, createdAt: iso(Date.now()), billingDay: 1, unitNotifications: 'webhook', digestEnabled: true, ...b }));
on('GET', '/admin/condominiums/:id', (m) => condos.find((c) => c.id === m[1]) ?? notFound());
on('PATCH', '/admin/condominiums/:id', (m, _q, b) => Object.assign(condos.find((c) => c.id === m[1]) ?? notFound(), b));
on('GET', '/admin/condominiums/:id/reservoirs', (m) => condoReservoirs(m[1]).map((r) => ({ ...r, state: reservoirState(r) })));
registerBillingDemo(on, (id) => unitsDemo.filter((u) => u.condominiumId === id).map(withMeters), (id) => condos.find((c) => c.id === id)?.name ?? '');
on('GET', '/admin/condominiums/:id/units', (m) => unitsDemo.filter((u) => u.condominiumId === m[1]).map(withMeters));
on('POST', '/admin/condominiums/:id/units', (m, _q, b) => {
  const { meterIds = [], ...rest } = b;
  const u = add(unitsDemo, { id: uid(Date.now() % 1e9), condominiumId: m[1], block: '', notifyAlerts: true, meters: [], ...rest, label: rest.block ? `${rest.block} · ${rest.number}` : rest.number });
  meters.forEach((x) => meterIds.includes(x.id) && (x.unitId = u.id));
  return withMeters(u);
});
on('GET', '/admin/condominiums/:id/contacts', (m) => contacts.filter((c) => c.condominiumId === m[1]));
on('POST', '/admin/condominiums/:id/contacts', (m, _q, b) => add(contacts, { id: uid(Date.now() % 1e9), condominiumId: m[1], notifyAlerts: true, notifyDigest: true, ...b }));
on('PATCH', '/admin/condominiums/:id/contacts/:cid', (m, _q, b) => Object.assign(contacts.find((c) => c.id === m[2]) ?? notFound(), b));
on('DELETE', '/admin/condominiums/:id/contacts/:cid', (m) => void remove(contacts, m[2]));
on('GET', '/admin/condominiums/:id/alerts', (m) => {
  const ids = condoDeviceIds(m[1]);
  return alerts
    .filter((a) => ids.has(a.deviceId))
    .map((a) => {
      const u = unitsDemo.find((x) => metersOfUnit(x).some((mm) => mm.deviceId === a.deviceId));
      return { ...a, deviceName: devices.find((d) => d.id === a.deviceId)?.name, unitId: u?.id ?? null, unitLabel: u?.label ?? null };
    });
});
on('GET', '/admin/condominiums/:id/alert-rules', (m) => {
  const ids = condoDeviceIds(m[1]);
  return { specific: rules.filter((r) => r.condominiumId === m[1] || (r.deviceId && ids.has(r.deviceId))), defaults: rules.filter((r) => !r.condominiumId && !r.deviceId) };
});
on('GET', '/admin/condominiums/:id/notifications', (m) => (m[1] === condos[0].id ? notifLog : []));
on('GET', '/admin/condominiums/:id/consumption', (m, q) => (q.get('format') === 'csv' ? toCsv(condoConsumption(m[1], q).rows.map(({ unitId: _u, meterId: _m, ...r }) => r)) : condoConsumption(m[1], q)));
on('POST', '/admin/condominiums/:id/consumption/send', (m) => ({ emails: contacts.filter((c) => c.condominiumId === m[1] && c.notifyDigest).map((c) => ({ to: c.email, status: 'sent' })) }));
on('POST', '/admin/condominiums/:id/meters/utility', () => ({ updated: 0 }));
on('POST', '/admin/condominiums/:id/manual-readings', (_m, _q, body) => { const b = body as { readings: unknown[] }; return { received: b.readings.length, saved: b.readings.length, errors: [] }; });
on('POST', '/admin/condominiums/:id/digest/send', (m) => ({ emails: contacts.filter((c) => c.condominiumId === m[1] && c.notifyDigest).map((c) => ({ to: c.email, status: 'sent' })), leaks: 1, webhookEvents: 2 }));
on('GET', '/admin/units/:id', (m) => withMeters(unitsDemo.find((u) => u.id === m[1]) ?? notFound()));
on('PATCH', '/admin/units/:id', (m, _q, b) => {
  const u = unitsDemo.find((x) => x.id === m[1]) ?? notFound();
  const { meterIds, ...rest } = b;
  Object.assign(u, rest);
  u.label = u.block ? `${u.block} · ${u.number}` : u.number;
  if (meterIds) meters.forEach((x) => (meterIds.includes(x.id) ? (x.unitId = u.id) : x.unitId === u.id && (x.unitId = null)));
  return withMeters(u);
});
on('DELETE', '/admin/units/:id', (m) => {
  meters.forEach((x) => x.unitId === m[1] && (x.unitId = null));
  remove(unitsDemo, m[1]);
});
on('GET', '/admin/units/:id/consumption', (m, q) => unitConsumption(m[1], q));

// Marca por condomínio (mesma regra do servidor, simplificada)
const condoBrands: Record<string, any> = {};
const demoOrg = (o: any, p: any = {}, logoUrl?: string) => ({ legalName: null, document: null, email: null, phone: null, whatsapp: null, website: null, address: null, city: null, state: null, zipCode: null, ...p, id: o.id, name: o.name, logoUrl: logoUrl ?? null, addressLine: [p.address, p.city].filter(Boolean).join(' · ') || null });
const demoResolve = (c?: any) => {
  const t = tenants[0];
  const b = (c && condoBrands[c.id]?.branding) || {};
  const own = !!(b.logoUrl || b.displayName);
  const name = b.displayName || (b.logoUrl ? c.name : t.branding.productName || t.name);
  const primaryColor = b.primaryColor || t.branding.primaryColor || '#257de0';
  return { source: own ? 'condominium' : 'tenant', displayName: name, logoUrl: b.logoUrl || (b.displayName ? null : t.branding.logoUrl) || null, primaryColor, secondaryColor: b.secondaryColor || t.branding.secondaryColor || primaryColor, supportEmail: t.branding.supportEmail || t.profile?.email || null, supportPhone: t.profile?.phone || null, footerText: b.footerText || t.branding.footerText || null, emailFromName: b.emailFromName || name, showPoweredBy: false, company: demoOrg(t, t.profile, t.branding.logoUrl), condominium: c ? demoOrg(c, demoCondoProfile(c), b.logoUrl) : null };
};
const demoCondoProfile = (c: any) => mergeBrand({ ...condoBrands[c.id]?.profile, document: c.document, address: c.address, city: c.city });
const demoCondoBrand = (c: any) => ({ branding: condoBrands[c.id]?.branding ?? {}, profile: demoCondoProfile(c), resolved: demoResolve(c), inherited: demoResolve() });
on('GET', '/admin/condominiums/:id/branding', (m) => demoCondoBrand(condos.find((c) => c.id === m[1]) ?? notFound()));
on('PATCH', '/admin/condominiums/:id/branding', (m, _q, b) => {
  const c = condos.find((x) => x.id === m[1]) ?? notFound();
  const { document = null, address = null, city = null, ...profile } = mergeBrand(demoCondoProfile(c), b.profile);
  Object.assign(c, { document, address, city });
  condoBrands[c.id] = { branding: mergeBrand(condoBrands[c.id]?.branding, b.branding), profile };
  return demoCondoBrand(c);
});

on('GET', '/public/branding', (_m, q) => brandOf(tenants.find((t) => t.slug === q.get('tenant') && t.active) ?? tenants[0]));
on('GET', '/admin/tenant', () => ({ ...tenants[0], usage: platformUsage() }));
on('PATCH', '/admin/tenant', (_m, _q, b) => Object.assign(tenants[0], { name: b.name ?? tenants[0].name, branding: mergeBrand(tenants[0].branding, b.branding), profile: mergeBrand(tenants[0].profile, b.profile) }));
on('GET', '/platform/tenants', () => tenants.map((t) => (t.isPlatform ? { ...t, usage: platformUsage() } : t)));
on('POST', '/platform/tenants', (_m, _q, b) => {
  if (tenants.some((t) => t.slug === b.slug)) throw Object.assign(new Error('Já existe uma empresa com esse identificador'), { status: 409 });
  return add(tenants, { id: `tnt-${Date.now()}`, slug: b.slug, name: b.name, isPlatform: false, active: true, branding: mergeBrand({ productName: b.name }, b.branding), domains: b.domains ?? [], limits: b.limits ?? {}, notes: b.notes ?? null, createdAt: iso(Date.now()), usage: { meters: 0, devices: 0, condominiums: 0, users: 1, readings24h: 0 } });
});
on('PATCH', '/platform/tenants/:id', (m, _q, b) => {
  const t = tenants.find((x) => x.id === m[1]) ?? notFound();
  const { branding, limits, ...rest } = b;
  return Object.assign(t, rest, { branding: mergeBrand(t.branding, branding), limits: { ...t.limits, ...limits } });
});

const leads = [
  { id: 'lead-1', name: 'Mariana Costa', email: 'mariana@exemplo.com.br', phone: '(11) 98888-0001', company: 'Residencial Jardim das Flores', profile: 'condominio', city: 'São Paulo', units: 120, utilities: ['agua', 'gas'], message: 'Queremos individualizar a água e o gás. Hoje a leitura é manual.', source: 'site', status: 'novo', notes: null, createdAt: iso(Date.now() - 2 * H) },
  { id: 'lead-2', name: 'Paulo Henrique', email: 'paulo@exemplo.com.br', phone: '(11) 97777-0002', company: 'Administradora Exemplo', profile: 'administradora', city: 'Santo André', units: 1800, utilities: ['agua', 'energia', 'reservatorios'], message: 'Administramos 22 condomínios.', source: 'site', status: 'em_contato', notes: 'Reunião marcada.', createdAt: iso(Date.now() - 50 * H) },
  { id: 'lead-3', name: 'Rita Lima', email: 'rita@exemplo.com.br', phone: null, company: 'Hidro Serviços', profile: 'prestadora', city: 'Campinas', units: 400, utilities: ['agua'], message: null, source: 'site', status: 'fechado', notes: null, createdAt: iso(Date.now() - 9 * 24 * H) },
];
on('GET', '/platform/orcamentos', () => leads);
on('PATCH', '/platform/orcamentos/:id', (m, _q, b) => Object.assign(leads.find((x) => x.id === m[1]) ?? notFound(), b));

const storage = {
  databaseBytes: 412_000_000,
  readingsBytes: 318_000_000,
  hotBytes: 96_000_000,
  compressedBytes: 222_000_000,
  minRawDays: 30,
  connections: connections.map((c, i) => {
    const devs = devices.filter((d) => d.connectionId === c.id).length;
    const oldest = Date.now() - (i ? 45 : 130) * 24 * H;
    return {
      id: c.id, name: c.name, tenant: 'SigmaPi', provider: c.name.split(' - ')[0], devices: devs, readings: devs * 144 * (i ? 45 : 130), readingsLastDay: devs * 144,
      oldest: iso(oldest), enabled: i === 0, rawDays: 90, startsAt: iso(oldest + 90 * 24 * H), cleanedUntil: i ? null : iso(Date.now() - 90 * 24 * H),
      lastRunAt: i ? null : iso(Date.now() - 9 * H), removedTotal: i ? 0 : devs * 120 * 40, lastError: null as string | null,
    };
  }),
};
on('GET', '/platform/storage', () => storage);
on('PUT', '/platform/storage/connections/:id', (m, _q, b) => {
  Object.assign(storage.connections.find((c) => c.id === m[1]) ?? notFound(), { enabled: b.enabled, rawDays: b.rawDays });
  return { ok: true };
});

on('GET', '/admin/users', () => users);
on('POST', '/admin/users', (_m, _q, b) => add(users, { id: uid(Date.now() % 1e9), name: b.name, email: b.email, role: b.role ?? 'viewer', active: true, condominiumIds: b.condominiumIds ?? null, lastLoginAt: null, createdAt: iso(Date.now()) }));
on('PATCH', '/admin/users/:id', (m, _q, b) => {
  const { password: _p, ...rest } = b;
  return Object.assign(users.find((x) => x.id === m[1]) ?? notFound(), rest);
});
on('POST', '/admin/users/:id/reset-link', () => ({ url: 'https://painel.exemplo.com.br/redefinir-senha#demonstracao', email: null }));

const auditDemo: AuditItem[] = (
  [
    [0.4, 0, 'update', 'condominium', condos[0].name, condos[0].id, null, [{ field: 'billing_day', from: 1, to: 5 }, { field: 'settings.waterTariff', from: 11.9, to: 12.75 }], 1],
    [3, 1, 'action', 'alert', null, null, 'Reconheceu um alerta: Caixa superior com nível baixo', [], 1],
    [26, 0, 'create', 'unit', '101', condos[1].id, null, [{ field: 'number', from: null, to: '101' }], 24],
    [49, 0, 'update', 'user', 'Lar Administradora', null, null, [{ field: 'condominium_ids', from: condos[0].name, to: `${condos[0].name}, ${condos[1].name}` }], 1],
    [75, 0, 'update', 'connection', 'GroupLink', null, null, [{ field: 'credentials', secret: true }], 1],
    [98, 0, 'action', 'condominium', condos[0].name, condos[0].id, 'Enviou o relatório de consumo', [], 1],
  ] as [number, number, AuditItem['action'], string, string | null, string | null, string | null, AuditItem['changes'], number][]
).map(([h, who, action, entity, entityName, condominiumId, label, changes, count], i) => ({
  id: String(100 - i), at: iso(Date.now() - h * H), requestId: `demo-${i}`, actorId: users[who].id, actorName: users[who].name, actorEmail: users[who].email, actorSupport: false, ip: null, action, entity, entityId: null, entityName, condominiumId, label, changes, count,
}));
on('GET', '/admin/audit', (_m, q) => {
  const s = (q.get('search') ?? '').toLowerCase();
  const eq = (k: string, v: string | null) => !q.get(k) || q.get(k) === v;
  const items = auditDemo.filter((a) => eq('condominiumId', a.condominiumId) && eq('actorId', a.actorId) && eq('entity', a.entity) && `${a.entityName} ${a.actorName} ${a.label}`.toLowerCase().includes(s));
  if (q.get('format') === 'csv') return ['data;quem;acao;registro', ...items.map((a) => [a.at, a.actorName, a.label ?? a.action, a.entityName ?? ''].join(';'))].join('\n');
  return { items, next: null };
});
on('GET', '/admin/audit/actors', () => users.slice(0, 2).map((u) => ({ id: u.id, name: u.name })));
on('GET', '/admin/audit/requests/:id/:entity/:action', (m) => {
  const a = auditDemo.find((x) => x.requestId === m[1]) ?? notFound();
  return Array.from({ length: a.count }, (_, i) => ({ ...a, id: `${a.id}-${i}`, entityName: String(101 + i), changes: [{ field: 'number', from: null, to: String(101 + i) }], count: 1 }));
});
on('DELETE', '/admin/users/:id', (m) => void remove(users, m[1]));

// ---- leitura em campo
const fieldSettings = { requirePhoto: true, saveLocation: false, aiReading: true, reviewSelf: true, ai: { limit: 500, used: 37 } };
/** Visor desenhado: a demonstração não usa foto de ninguém. */
const demoVisor = (text: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="#5b6672"/><circle cx="200" cy="200" r="160" fill="#e9ecef" stroke="#2b3440" stroke-width="16"/><rect x="85" y="150" width="230" height="60" rx="6" fill="#15191f"/><text x="200" y="195" font-family="monospace" font-size="42" fill="#fff" text-anchor="middle" letter-spacing="4">${text}</text><text x="200" y="260" font-family="sans-serif" font-size="26" fill="#2b3440" text-anchor="middle">m³</text></svg>`)}`;
const fieldPrevious = (m: Meter) => 120 + (meters.indexOf(m) * 37.413) % 300;
const fieldList: any[] = unitsDemo.slice(0, 4).flatMap((u, i) => {
  const m = metersOfUnit(u)[0];
  if (!m) return [];
  const prev = Math.round(fieldPrevious(m) * 1000) / 1000;
  const value = [prev - 3.2, prev + 9.418, prev + 942, prev + 11.07][i];
  const review = i === 0 || i === 2;
  return [{ id: `campo-${i}`, meterId: m.id, unitId: u.id, condominiumId: u.condominiumId, source: 'reader', value: Math.round(value * 1000) / 1000, originalValue: null, readAt: iso(Date.now() - (i + 1) * H), receivedAt: iso(Date.now() - i * H), previousValue: prev, previousAt: iso(Date.now() - 30 * 24 * H), telemetryValue: null, occurrence: null, note: null, issues: i === 0 ? ['lower'] : i === 2 ? ['too_high', 'ai_mismatch'] : [], aiStatus: 'done', ai: { value: Math.round((i === 2 ? prev + 9.42 : value) * 1000) / 1000, confidence: 'high', reason: null }, status: review ? 'review' : 'accepted', applied: !review, hasPhoto: true, readerName: 'Leiturista Exemplo', latitude: null, longitude: null, reviewedBy: null, reviewedAt: null, reviewNote: null }];
});
const fieldCurrent = (meterId: string) => fieldList.filter((f) => f.meterId === meterId && f.status !== 'rejected').sort((a, b) => b.readAt.localeCompare(a.readAt))[0] ?? null;
const fieldMeters = (condoId: string) => unitsDemo.filter((u) => u.condominiumId === condoId).flatMap((u) => metersOfUnit(u).map((m) => ({ m, u })));
on('GET', '/admin/field/condominiums', () =>
  condos.map((c) => {
    const ms = fieldMeters(c.id);
    return { id: c.id, name: c.name, address: c.address, city: c.city, meters: ms.length, done: ms.filter((x) => fieldCurrent(x.m.id)).length, cycleStart: iso(Date.now() - 20 * 24 * H) };
  }),
);
on('GET', '/admin/field/condominiums/:id/package', (m) => {
  const c = condos.find((x) => x.id === m[1]) ?? notFound();
  return {
    condominium: { id: c.id, name: c.name, address: c.address, city: c.city },
    brand: { productName: brandOf(tenants[0]).productName, logoUrl: brandOf(tenants[0]).logoUrl, primaryColor: brandOf(tenants[0]).primaryColor },
    cycleStart: iso(Date.now() - 20 * 24 * H),
    generatedAt: iso(Date.now()),
    settings: fieldSettings,
    meters: fieldMeters(c.id).map(({ m: x, u }) => ({ id: x.id, code: x.code, name: x.name, utility: x.utility, unit: x.unit, mainMeter: false, unitId: u.id, block: u.block, unitLabel: u.block ? `${u.block} · ${u.number}` : u.number, previous: { value: Math.round(fieldPrevious(x) * 1000) / 1000, time: iso(Date.now() - 30 * 24 * H) }, dailyAverage: 0.4, current: fieldCurrent(x.id) })),
  };
});
on('POST', '/admin/field/readings', (_m, _q, b) => {
  const x = meters.find((y) => y.id === b.meterId) ?? notFound();
  const u = unitsDemo.find((y) => y.id === x.unitId)!;
  const prev = Math.round(fieldPrevious(x) * 1000) / 1000;
  const issues = b.value === undefined ? [] : b.value < prev ? ['lower'] : b.value - prev > 60 ? ['too_high'] : [];
  return add(fieldList, { ...b, unitId: u.id, condominiumId: u.condominiumId, source: 'reader', value: b.value ?? null, originalValue: null, receivedAt: iso(Date.now()), previousValue: prev, previousAt: iso(Date.now() - 30 * 24 * H), telemetryValue: null, occurrence: b.occurrence ?? null, note: b.note ?? null, issues, status: issues.length || b.occurrence ? 'review' : 'accepted', applied: !issues.length, hasPhoto: !!b.photo, readerName: 'Ana Souza', latitude: null, longitude: null, reviewedBy: null, reviewedAt: null, reviewNote: null, aiStatus: null, ai: null });
});
on('GET', '/admin/field/readings', (_m, q) => {
  const all = fieldList.filter((f) => (!q.get('status') || f.status === q.get('status')) && (!q.get('condominiumId') || f.condominiumId === q.get('condominiumId')));
  const items = all.map((f) => {
    const x = meters.find((y) => y.id === f.meterId)!;
    const u = unitsDemo.find((y) => y.id === f.unitId)!;
    return { ...f, photo: undefined, meterCode: x.code, utility: x.utility, unit: x.unit, condominiumName: condos.find((c) => c.id === f.condominiumId)!.name, unitLabel: u.block ? `${u.block} · ${u.number}` : u.number };
  });
  return { total: items.length, pending: fieldList.filter((f) => f.status === 'review').length, items: items.sort((a, b) => b.readAt.localeCompare(a.readAt)) };
});
on('GET', '/admin/field/readings/:id/photo', (m) => {
  const f = fieldList.find((x) => x.id === m[1]) ?? notFound();
  return f.photo ?? demoVisor((f.ai?.value ?? f.value).toFixed(3).replace('.', ',').padStart(9, '0'));
});
on('POST', '/admin/field/readings/:id/review', (m, _q, b) => {
  const f = fieldList.find((x) => x.id === m[1]) ?? notFound();
  const corrected = b.action === 'accept' && b.value !== undefined && b.value !== f.value;
  return Object.assign(f, { status: b.action === 'accept' ? 'accepted' : 'rejected', originalValue: corrected ? f.value : f.originalValue, value: corrected ? b.value : f.value, reviewedBy: 'Ana Souza', reviewedAt: iso(Date.now()) });
});
// ---- autoleitura
let selfPeriod: { openedAt: string; closesAt: string } | null = { openedAt: iso(Date.now() - 2 * DAY), closesAt: iso(Date.now() + 3 * DAY) };
const selfSent = new Map<string, { value: number; readAt: string }>();
const selfToken = (unitId: string) => `exemplo-${unitId}`;
const selfOpen = () => !!selfPeriod && Date.parse(selfPeriod.closesAt) > Date.now();
const selfStatus = (condoId: string) => ({
  period: selfPeriod && { ...selfPeriod, open: selfOpen() },
  units: unitsDemo
    .filter((u) => u.condominiumId === condoId && metersOfUnit(u).length)
    .map((u, i) => {
      const ms = metersOfUnit(u);
      return { id: u.id, label: u.block ? `${u.block} · ${u.number}` : u.number, responsibleName: u.responsibleName, phone: u.phone, token: selfToken(u.id), meters: ms.length, done: i % 3 === 0 ? ms.length : ms.filter((m) => selfSent.has(m.id)).length };
    }),
});
on('GET', '/admin/field/condominiums/:id/self-reading', (m) => selfStatus(m[1]));
on('POST', '/admin/field/condominiums/:id/self-reading', (m, _q, b) => {
  selfPeriod = { openedAt: selfOpen() ? selfPeriod!.openedAt : iso(Date.now()), closesAt: new Date(`${b.closesOn}T23:59:59`).toISOString() };
  return selfStatus(m[1]);
});
on('DELETE', '/admin/field/condominiums/:id/self-reading', (m) => {
  selfPeriod = selfPeriod && { ...selfPeriod, closesAt: iso(Date.now()) };
  return selfStatus(m[1]);
});
on('POST', '/admin/field/units/:id/self-reading-link', (m) => ({ token: selfToken(m[1]) }));
on('GET', '/public/autoleitura/:token', (m) => {
  const u = unitsDemo.find((x) => selfToken(x.id) === m[1]) ?? notFound();
  const b = brandOf(tenants[0]);
  return {
    brand: { productName: b.productName, logoUrl: b.logoUrl, primaryColor: b.primaryColor },
    condominiumName: condos.find((c) => c.id === u.condominiumId)!.name,
    unitLabel: u.block ? `${u.block} · ${u.number}` : u.number,
    open: selfOpen(),
    closesAt: selfPeriod?.closesAt ?? null,
    meters: metersOfUnit(u).map((x) => ({ id: x.id, code: x.code, utility: x.utility, unit: x.unit, previous: { value: Math.round(fieldPrevious(x) * 1000) / 1000, time: iso(Date.now() - 30 * DAY) }, dailyAverage: 0.4, sent: selfSent.get(x.id) ?? null })),
  };
});
on('POST', '/public/autoleitura/:token', (_m, _q, b) => {
  const sent = { value: b.value, readAt: iso(Date.now()) };
  selfSent.set(b.meterId, sent);
  return sent;
});
registerResidentsDemo(on, {
  units: () => unitsDemo.map(withMeters),
  condoName: (id) => condos.find((c) => c.id === id)?.name ?? '',
  brand: () => brandOf(tenants[0]),
  photo: demoVisor,
  selfReading: (unitId) => (selfOpen() ? { token: selfToken(unitId), closesAt: selfPeriod!.closesAt } : null),
});
on('POST', '/public/convite/accept', () => ({ token: 'demo', expiresIn: 43200, user: demoUser }));
on('GET', '/admin/field/settings', () => fieldSettings);
on('PATCH', '/admin/field/settings', (_m, _q, b) => Object.assign(fieldSettings, b));

function notFound(): never {
  throw Object.assign(new Error('Não encontrado (demonstração)'), { status: 404 });
}
function add<T>(list: T[], item: T): T {
  list.push(item);
  return item;
}
function remove<T extends { id: string }>(list: T[], id: string) {
  const i = list.findIndex((x) => x.id === id);
  if (i >= 0) list.splice(i, 1);
}

export async function demoRequest<T>(method: string, pathWithQuery: string, body?: unknown): Promise<T> {
  await new Promise((r) => setTimeout(r, 120 + Math.random() * 180));
  const [path, query = ''] = pathWithQuery.split('?');
  for (const [m, re, h] of routes) {
    if (m !== method) continue;
    const match = path.match(re);
    if (match) return JSON.parse(JSON.stringify(h(match, new URLSearchParams(query), body ?? {}) ?? null)) as T;
  }
  throw Object.assign(new Error(`Rota não simulada: ${method} ${path}`), { status: 404 });
}

// ---------------------------------------------------------------- tempo real simulado
type Listener = (payload: any) => void;
const listeners = new Map<string, Set<Listener>>();
export const bus = {
  on(evt: string, fn: Listener) {
    if (!listeners.has(evt)) listeners.set(evt, new Set());
    listeners.get(evt)!.add(fn);
    return () => listeners.get(evt)!.delete(fn);
  },
  emit(evt: string, payload: unknown) {
    listeners.get(evt)?.forEach((fn) => fn(payload));
  },
};

let started = false;
/** Emite leituras a cada ~1,5 s e, de vez em quando, abre um alerta. */
export function startDemoStream() {
  if (started) return;
  started = true;
  let tick = 0;
  setInterval(() => {
    tick++;
    const online = devices.filter((d) => d.status === 'online');
    for (let k = 0; k < 2; k++) {
      const d = online[Math.floor(Math.random() * online.length)];
      const now = Date.now();
      d.lastSeenAt = iso(now);
      for (const m of metricsOf(d).slice(0, 2)) bus.emit('reading', { deviceId: d.id, time: iso(now), metric: m, value: valueAt(d, m, now), unit: unitOf(m, d) });
    }
    if (tick % 40 === 0) {
      const r = reservoirs[Math.floor(Math.random() * reservoirs.length)];
      const a: Alert = {
        id: uid(alertSeq++),
        ruleId: uid(501),
        deviceId: r.deviceId!,
        severity: 'warning',
        status: 'open',
        message: `${r.name}: variação brusca de nível (−8% em 10 min)`,
        value: null,
        triggeredAt: iso(Date.now()),
      };
      alerts.unshift(a);
      bus.emit('alert', a);
    }
  }, 1500);
}


// ---- Padrão de consumo por dispositivo (simulado) ----
function demoPattern(deviceId: string) {
  const meter = meters.find((m) => m.deviceId === deviceId);
  const res = reservoirs.find((r) => r.deviceId === deviceId);
  if (!meter && !res) return notFound();
  const seed = [...deviceId].reduce((a, c) => a + c.charCodeAt(0), 0);
  const kind = res ? 'reservoir' : 'meter';
  const unit = res ? 'L' : (meter!.unit ?? 'm3');
  const k = res ? 1000 * (res.capacityLiters / 10000) : 1;
  const base = (h: number, weekend: boolean) => {
    if (h >= 1 && h < 5) return res ? 0.02 : 0;
    if (h === 7 || h === (weekend ? 11 : 20)) return 0.09;
    if (h === 19 || h === 21 || h === 8) return 0.04;
    if (h >= 6 && h <= 22) return 0.018;
    return 0.004;
  };
  const stat = (v: number, spread: number) => ({ n: 20, q10: v * (1 - spread * 1.6), q25: v * (1 - spread), median: v, q75: v * (1 + spread), q90: v * (1 + spread * 1.6) });
  const hourly = (weekend: boolean) => Array.from({ length: 24 }, (_, h) => ({ ...stat(base(h, weekend) * k * (0.9 + (seed % 5) * 0.05), 0.35), activeShare: h >= 1 && h < 5 && !res ? 0 : 1 }));
  const cum = (weekend: boolean) => {
    let acc = 0;
    return Array.from({ length: 24 }, (_, h) => stat((acc += base(h, weekend) * k), 0.15));
  };
  const day = (weekend: boolean) => stat(Array.from({ length: 24 }, (_, h) => base(h, weekend) * k).reduce((a, b) => a + b, 0), 0.15);
  const variant = seed % 4;
  const status = variant === 1 ? 'learning' : variant === 2 ? 'adapting' : 'ready';
  const tz = 'America/Sao_Paulo';
  const now = Date.now();
  const hourStart = Math.floor(now / H) * H;
  const recent = Array.from({ length: 24 }, (_, i) => hourStart - (24 - i) * H).map((t) => {
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(t)) % 24;
    const wd = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(t);
    const leak = variant === 3 && hour >= 1 && hour < 5 ? 0.012 : 0;
    return { t: iso(t), value: base(hour, wd === 'Sat' || wd === 'Sun') * k * (0.85 + ((t / H) % 7) * 0.05) + leak };
  });
  const reasons = variant === 3
    ? [{ check: 'night', score: 3.4, value: 0.012, expected: 0, limit: 0.006, text: 'consumo contínuo de madrugada de pelo menos 12 L por hora (o normal é 0 L); possível vazamento' }]
    : [];
  const daysAgo = (d: number) => iso(now - d * 24 * H).slice(0, 10);
  return {
    deviceId,
    kind,
    unit,
    timezone: tz,
    requirements: { minDays: 14, minHoursPerDay: 20, windowDays: 56, halfLifeDays: 14, minDaysAfterChange: 7 },
    learnedAt: iso(now - 6 * H),
    pattern: {
      status,
      validDays: status === 'learning' ? 9 : status === 'adapting' ? 4 : 42,
      requiredDays: status === 'learning' ? 14 : status === 'adapting' ? 7 : 14,
      firstDay: daysAgo(42),
      lastDay: daysAgo(1),
      adaptedSince: status === 'adapting' ? daysAgo(4) : null,
      change: status === 'adapting' ? 'up' : null,
      scale: res ? 5 : 0.005,
      hourly: { weekday: hourly(false), weekend: hourly(true) },
      cumulative: { weekday: cum(false), weekend: cum(true) },
      daily: { weekday: day(false), weekend: day(true) },
      night: stat(0, 0),
      level: null,
    },
    evaluation: status === 'ready' ? { score: reasons.length ? 3.4 : 0.4, reasons, evaluatedAt: iso(hourStart + 7 * 60_000 - (now - hourStart < 7 * 60_000 ? H : 0)) } : null,
    recent,
    recentLevels: [],
  };
}

// ---------------------------------------------------------------- comparação de consumo
/** Mesma resposta de GET /admin/reports/compare, calculada no navegador (horário local). */
function demoCompare(q: URLSearchParams) {
  const kind = q.get('kind') === 'reservoir' ? 'reservoir' : 'meter';
  const utility = (q.get('utility') ?? 'water') as 'water' | 'energy' | 'gas';
  const condoId = q.get('condominiumId');
  const ids = new Set((q.get('ids') ?? '').split(',').filter(Boolean));
  const now = Date.now();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dkey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const specs = (q.get('periods') ?? '')
    .split(',')
    .filter(Boolean)
    .slice(0, 4)
    .map((t) => {
      const [a, b] = t.split('..');
      return a <= (b ?? a) ? { from: a, to: b ?? a } : { from: b, to: a };
    });
  const days = (p: { from: string; to: string }) => Math.round((Date.parse(`${p.to}T12:00:00`) - Date.parse(`${p.from}T12:00:00`)) / DAY) + 1;
  const bucket: 'hour' | 'day' = q.get('bucket') === 'day' || specs.some((p) => days(p) > 3) ? 'day' : 'hour';
  const periods = specs.map((p) => {
    const [y, m, d] = p.from.split('-').map(Number);
    const n = days(p);
    const start = new Date(y, m - 1, d).getTime();
    const end = new Date(y, m - 1, d + n).getTime();
    const slots: { key: string; a: number; b: number }[] = [];
    for (let i = 0; i < n; i++) {
      const day0 = new Date(y, m - 1, d + i);
      if (bucket === 'day') slots.push({ key: dkey(day0), a: day0.getTime(), b: new Date(y, m - 1, d + i + 1).getTime() });
      else for (let h = 0; h < 24; h++) slots.push({ key: `${dkey(day0)}T${pad(h)}`, a: new Date(y, m - 1, d + i, h).getTime(), b: new Date(y, m - 1, d + i, h + 1).getTime() });
    }
    return { ...p, days: n, start, end, slots };
  });

  type T = { id: string; deviceId: string; name: string; code: string | null; condominiumId: string | null; condominium: string | null; unitLabel: string | null; mainMeter: boolean; capacity?: number };
  const condoName = (id: string | null | undefined) => condos.find((c) => c.id === id)?.name ?? null;
  const all: T[] =
    kind === 'meter'
      ? meters
          .filter((m) => m.utility === utility && m.deviceId)
          .map((m) => {
            const u = unitsDemo.find((x) => x.id === m.unitId);
            return { id: m.id, deviceId: m.deviceId!, name: m.name, code: m.code, condominiumId: u?.condominiumId ?? null, condominium: condoName(u?.condominiumId), unitLabel: u ? (u.block ? `${u.block} · ${u.number}` : u.number) : null, mainMeter: !!m.settings?.mainMeter };
          })
      : reservoirs
          .filter((r) => r.deviceId)
          .map((r) => {
            const cid = r.condominiumId ?? condos.find((c) => c.name === r.groupName)?.id ?? null;
            return { id: r.id, deviceId: r.deviceId!, name: r.name, code: null, condominiumId: cid, condominium: condoName(cid) ?? r.groupName ?? null, unitLabel: null, mainMeter: false, capacity: r.capacityLiters };
          });
  const available = all.filter((t) => !condoId || t.condominiumId === condoId);
  const targets = available.filter((t) => (ids.size ? ids.has(t.id) : !t.mainMeter));

  const usage = (t: T, a: number, b: number): number | null => {
    const d = devices.find((x) => x.id === t.deviceId)!;
    const end = Math.min(b, lastTime(d));
    if (end <= a) return null;
    if (kind === 'meter') return totalizer(d.id, end) - totalizer(d.id, a);
    let out = 0;
    let prev = level(d.id, a);
    for (let x = a + 15 * 60_000; x <= end; x += 15 * 60_000) {
      const v = level(d.id, x);
      if (v < prev) out += prev - v;
      prev = v;
    }
    return (out / 100) * (t.capacity ?? 0) / 1000;
  };
  const values = targets.map((t) => periods.map((p) => p.slots.map((s) => (s.a >= now ? null : usage(t, s.a, s.b)))));

  const sum = (xs: (number | null | undefined)[]) => (xs.some((x) => x !== null && x !== undefined) ? xs.reduce<number>((s, x) => s + (x ?? 0), 0) : null);
  const r3 = (v: number | null) => (v === null ? null : round(v));
  const change = (a: number | null, b: number | null) => (a === null || b === null || b <= 0 ? null : Math.round(((a - b) / b) * 1000) / 10);
  const first = periods[0];
  const firstComplete = !first || now >= first.end;
  const completed = !first ? 0 : firstComplete ? first.slots.length : Math.max(0, first.slots.findIndex((s) => s.b > now));
  const cut = firstComplete ? undefined : completed;

  const outPeriods = periods.map((p, i) => {
    const slots = p.slots.map((s, j) => ({ key: s.key, value: r3(sum(values.map((v) => v[i][j]))) }));
    const total = r3(sum(slots.map((s) => s.value)));
    const sameTime = firstComplete ? total : r3(sum(slots.slice(0, cut).map((s) => s.value)));
    const complete = now >= p.end;
    const elapsed = complete ? p.days : Math.max((now - p.start) / DAY, 1 / 24);
    const peak = slots.reduce<{ key: string; value: number } | null>((best, s) => (s.value !== null && (!best || s.value > best.value) ? { key: s.key, value: s.value } : best), null);
    return { from: p.from, to: p.to, start: iso(p.start), end: iso(p.end), days: p.days, complete, slots, total, sameTime, dailyAverage: total === null ? null : round(total / elapsed), peak, itemsWithData: values.filter((v) => v[i].some((x) => x !== null)).length, variationPercent: null as number | null };
  });
  for (let i = 1; i < outPeriods.length; i++) outPeriods[i].variationPercent = firstComplete ? change(outPeriods[0].total, outPeriods[i].total) : change(outPeriods[0].sameTime, outPeriods[i].sameTime);

  const items = targets
    .map((t, k) => {
      const totals = periods.map((_, i) => r3(sum(values[k][i])));
      const sameTime = periods.map((_, i) => r3(sum(values[k][i].slice(0, cut))));
      const ref = firstComplete ? totals : sameTime;
      return { id: t.id, name: t.name, code: t.code, condominiumId: t.condominiumId, condominium: t.condominium, unitLabel: t.unitLabel, mainMeter: t.mainMeter, totals, sameTime, variationPercent: periods.length > 1 ? change(ref[0], ref[1]) : null };
    })
    .sort((a, b) => (b.totals[0] ?? -1) - (a.totals[0] ?? -1));
  const ref = (t: T) => ({ id: t.id, name: t.name, code: t.code, condominiumId: t.condominiumId, condominium: t.condominium, unitLabel: t.unitLabel, mainMeter: t.mainMeter });
  return {
    kind,
    utility: kind === 'meter' ? utility : null,
    unit: kind === 'meter' && utility === 'energy' ? 'kWh' : 'm³',
    bucket,
    timezone: 'America/Sao_Paulo',
    firstComplete,
    completedSlots: completed,
    periods: outPeriods,
    items,
    available: all.map(ref),
  };
}

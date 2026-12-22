export type DeviceKind = 'meter' | 'reservoir' | 'gateway' | 'other';
export type DeviceStatus = 'online' | 'offline' | 'unknown';
export type Severity = 'info' | 'warning' | 'critical';
export type AlertStatus = 'open' | 'acknowledged' | 'resolved';
export type Role = 'reader' | 'viewer' | 'operator' | 'admin';
export type Bucket = '5 minutes' | '15 minutes' | '1 hour' | '1 day' | '1 week' | '1 month';

export interface SessionUser {
  id: string | null;
  name: string;
  email?: string;
  role: Role;
  accessScope?: 'company' | 'condominiums' | 'unit';
  /** Tem unidade na área do morador (só morador ou, também, da equipe). */
  resident?: boolean;
  /** Preenchido para quem tem acesso restrito (o primeiro condomínio). */
  condominiumId?: string | null;
  /** Condomínios liberados (síndico: um; administradora: vários); null = todos. */
  condominiumIds?: string[] | null;
  tenantId?: string;
  /** Marca da empresa em que o usuário está. */
  tenant?: Brand;
  /** Equipe da plataforma (pode criar e acessar as empresas clientes). */
  isPlatformAdmin?: boolean;
  /** Equipe da plataforma dentro de uma empresa cliente. */
  actingAsTenant?: boolean;
}

/** Marca pública da empresa (login, painel e e-mails). */
export interface Brand {
  tenantId: string;
  slug: string;
  name: string;
  productName: string;
  logoUrl: string | null;
  iconUrl?: string | null;
  /** Versão do ícone do aplicativo (vai na URL). */
  iconVersion?: string;
  /** Marca de um condomínio (usuário restrito a ele). */
  condominiumId?: string | null;
  primaryColor: string | null;
  supportEmail: string | null;
  supportPhone?: string | null;
  isPlatform: boolean;
  showPoweredBy?: boolean;
}

/** Dados cadastrais e contatos (empresa ou condomínio). */
export interface OrgProfile {
  legalName?: string;
  document?: string;
  email?: string;
  phone?: string;
  whatsapp?: string;
  website?: string;
  address?: string;
  city?: string;
  state?: string;
  zipCode?: string;
}

/** Marca própria do condomínio; o que ficar vazio usa a da empresa. */
export interface CondoBranding {
  displayName?: string;
  logoUrl?: string;
  iconUrl?: string;
  primaryColor?: string;
  secondaryColor?: string;
  emailFromName?: string;
  footerText?: string;
}

export interface BrandOrg extends Record<keyof OrgProfile, string | null> {
  id: string;
  name: string;
  logoUrl: string | null;
  addressLine: string | null;
}

/** Marca pronta para usar: condomínio completado com a empresa. */
export interface ResolvedBrand {
  source: 'tenant' | 'condominium';
  displayName: string;
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  supportEmail: string | null;
  supportPhone: string | null;
  footerText: string | null;
  emailFromName: string;
  showPoweredBy: boolean;
  company: BrandOrg;
  condominium: BrandOrg | null;
}

export interface CondoBrandSettings {
  branding: CondoBranding;
  profile: OrgProfile;
  resolved: ResolvedBrand;
  /** Só a da empresa: vale para os campos vazios. */
  inherited: ResolvedBrand;
}

export interface TenantBranding {
  secondaryColor?: string;
  footerText?: string;
  productName?: string;
  logoUrl?: string;
  /** Ícone quadrado do aplicativo no celular (padrão: a logo). */
  iconUrl?: string;
  primaryColor?: string;
  emailFromName?: string;
  supportEmail?: string;
  showPoweredBy?: boolean;
}

export interface TenantLimits {
  maxMeters?: number | null;
  maxCondominiums?: number | null;
  maxUsers?: number | null;
  /** Fotos lidas por IA por mês. Vazio ou zero: não liberado. */
  aiPhotosPerMonth?: number | null;
}

export interface TenantUsage {
  meters: number;
  devices: number;
  condominiums: number;
  users: number;
  readings24h: number;
}

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  isPlatform: boolean;
  active: boolean;
  branding: TenantBranding;
  profile?: OrgProfile;
  domains: string[];
  limits: TenantLimits;
  notes: string | null;
  createdAt: string;
  usage: TenantUsage;
}

export interface DeviceLocation {
  latitude?: number;
  longitude?: number;
  address?: string;
  site?: string;
}

export interface Device {
  id: string;
  connectionId: string;
  externalId: string;
  name: string;
  kind: DeviceKind;
  status: DeviceStatus;
  lastSeenAt: string | null;
  location: DeviceLocation | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface Paged<T> {
  total: number;
  items: T[];
}

export interface LatestReading {
  deviceId: string;
  metric: string;
  time: string;
  value: number;
  unit: string | null;
}

export interface SeriesPoint {
  time: string;
  avg: number;
  min: number;
  max: number;
  last: number;
  count: number;
}

export interface RawReading {
  time: string;
  metric: string;
  value: number;
  unit: string | null;
}

export interface Meter {
  id: string;
  deviceId: string | null;
  code: string;
  name: string;
  utility: 'water' | 'energy' | 'gas';
  unit: string;
  consumerUnit: string | null;
  groupName: string | null;
  multiplier: number;
  active: boolean;
  unitId?: string | null;
  /** Condomínio e unidade onde o medidor está (lista de medidores). */
  condominiumId?: string | null;
  condominiumName?: string | null;
  unitLabel?: string | null;
  settings?: MeterSettings;
  latest?: { time: string; value: number; unit: string } | null;
}

/** Troca do aparelho de um medidor (leituras do visor). */
export interface MeterReplacement {
  id: string;
  meterId: string;
  replacedAt: string;
  oldCode: string;
  newCode: string;
  oldFinalReading: number | null;
  newInitialReading: number;
  reason: string | null;
  createdBy: string | null;
}

/** Troca dentro do período de um relatório de consumo. */
export interface MeterSwap {
  data: string;
  medidor_retirado: string;
  leitura_retirada: number | null;
  medidor_instalado: string;
  leitura_instalacao: number;
}

export interface ReservoirState {
  levelPercent: number | null;
  volumeLiters: number | null;
  status: 'low' | 'normal' | 'high' | 'unknown';
  /** Faixa detalhada: crítico < baixo < normal < alto < transbordo. */
  band?: 'critical' | 'low' | 'normal' | 'high' | 'overflow' | 'unknown';
  measuredAt: string | null;
}

export interface ReservoirSettings {
  criticalLevelPercent?: number | null;
  overflowLevelPercent?: number | null;
  fireReservePercent?: number | null;
  sensorOffsetCm?: number | null;
  labels?: { critical?: string | null; low?: string | null; high?: string | null; overflow?: string | null };
  shape?: 'cilindro' | 'caixa' | 'cisterna';
  syncFromProvider?: boolean;
}

/** Dados ao vivo do provedor (hoje: supervisório da Metam). */
export interface ReservoirProviderData {
  provider?: string;
  widgetId?: number | null;
  supervisoryId?: number | null;
  supervisoryName?: string | null;
  percentage?: number | null;
  value?: number | null;
  unit?: string | null;
  status?: string | null;
  trend?: 'up' | 'down' | 'neutral' | string | null;
  dailyConsumption?: number | null;
  consumptionUnit?: string | null;
  hourlyConsumption?: { time: string; value: number }[];
  communicating?: boolean;
  onAlert?: boolean;
  lastReport?: string | null;
  alertWithoutCommunication?: boolean;
  delayedCommunicationAlertMinutes?: number | null;
  updatedAt?: string;
}

export interface Reservoir {
  id: string;
  deviceId: string | null;
  name: string;
  groupName: string | null;
  condominiumId?: string | null;
  capacityLiters: number;
  heightCm: number | null;
  minLevelPercent: number;
  maxLevelPercent: number;
  active: boolean;
  settings?: ReservoirSettings;
  source?: string | null;
  providerData?: ReservoirProviderData | null;
  state?: ReservoirState;
}

export interface Alert {
  id: string;
  ruleId: string | null;
  /** Nulo em alertas do condomínio inteiro (ex.: consumo total do dia). */
  deviceId: string | null;
  condominiumId?: string | null;
  severity: Severity;
  status: AlertStatus;
  message: string;
  value: number | null;
  triggeredAt: string;
  acknowledgedAt?: string | null;
  acknowledgedBy?: string | null;
  resolvedAt?: string | null;
  /** rule = regra do SigmaPi; provider = alarme enviado pelo provedor. */
  source?: 'rule' | 'provider';
  code?: string | null;
}

export type AlertCondition = 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq' | 'no_data';

export interface AlertRule {
  id: string;
  name: string;
  deviceId: string | null;
  condominiumId?: string | null;
  deviceKind: DeviceKind | null;
  metric: string;
  condition: AlertCondition;
  threshold: number;
  severity: Severity;
  autoResolve: boolean;
  notify: { emails?: string[]; webhookUrls?: string[] };
  enabled: boolean;
}

export interface Overview {
  generatedAt: string;
  devices: { kind: DeviceKind; status: DeviceStatus; total: number }[];
  openAlerts: { severity: Severity; total: number }[];
  ingestion: { last_hour: number; devices_reporting: number };
  consumption: { todayUntilNow: number; yesterdaySamePeriod: number; variationPercent: number | null };
}

export interface LeakSuspect {
  meterId: string;
  code: string;
  name: string;
  consumerUnit: string | null;
  minNightHourly: number;
  estimatedDailyLoss: number;
  unit: string;
  nightsAnalyzed: number;
}

export interface ConsumptionAnomaly {
  meterId: string;
  code: string;
  name: string;
  today: number;
  baseline: number;
  ratio: number;
  type: 'acima_do_normal' | 'abaixo_do_normal';
  unit: string;
}

export interface ReservoirForecast {
  reservoirId: string;
  name: string;
  levelPercent: number | null;
  trendPercentPerHour: number | null;
  trendLitersPerHour: number | null;
  hoursToMinimum: number | null;
  hoursToEmpty: number | null;
  status: 'sem_dados' | 'esvaziando' | 'enchendo' | 'estavel';
}

export interface ProviderInfo {
  code: string;
  name: string;
  pull: boolean;
  /** Integração de saída (o SigmaPi envia dados). */
  outbound?: boolean;
  /** Textos do formulário da integração de saída. */
  panel?: { title: string; intro: string; keyLabel: string; baseUrl: string; metersIntro: string };
  webhook: boolean;
}

export interface Connection {
  id: string;
  providerCode: string;
  name: string;
  enabled: boolean;
  settings: Record<string, unknown>;
  lastSyncAt: string | null;
  lastError: string | null;
  createdAt: string;
  /** Próxima coleta automática permitida (intervalo mínimo ou espera após erro). */
  nextSyncAt?: string | null;
  failureCount?: number;
  /** Status de saúde informado pelo provedor (ex.: SPC Manager da TIM). */
  health?: ProviderHealth | null;
}

export type ProviderHealthStatus = 'ok' | 'degraded' | 'down' | 'unknown';

export interface ProviderHealth {
  status: ProviderHealthStatus;
  checkedAt: string;
  message?: string | null;
  services?: { name: string; status: ProviderHealthStatus; message?: string | null }[];
  /** Resumo da última coleta pela API. */
  collect?: { at: string; requests: number; rows: number; readings: number; units: number; note?: string | null };
}

export interface SyncResult {
  devices: number;
  readings: number;
  alarms?: number;
  requests?: number;
  warnings?: string[];
  health?: ProviderHealth;
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  enabled: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface WebhookSub {
  id: string;
  name: string;
  url: string;
  events: string[];
  enabled: boolean;
  lastStatus: string | null;
  lastDeliveryAt: string | null;
  secret?: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  /** Condomínios liberados; null = empresa inteira. */
  condominiumIds?: string[] | null;
}

export interface ConsumptionReport {
  period: { from: string; to: string; bucket: Bucket };
  totals: { meterId: string; code: string; name: string; total: number; unit: string }[];
  rows: Record<string, string | number | null>[];
}

export interface TableReport {
  period: { from: string; to: string; bucket?: Bucket };
  rows: Record<string, string | number | null>[];
}

/** Eventos do Socket.IO /realtime. */
export interface ReadingEvent {
  deviceId: string;
  time: string;
  metric: string;
  value: number;
  unit?: string | null;
}
export interface DeviceStatusEvent {
  deviceId: string;
  status: DeviceStatus;
  lastSeenAt: string | null;
}

// ---------------------------------------------------------------- condomínios
export type UnitNotifications = 'webhook' | 'email' | 'off';

export interface Condominium {
  id: string;
  name: string;
  externalCode: string | null;
  document: string | null;
  address: string | null;
  city: string | null;
  groupName: string | null;
  billingDay: number;
  unitNotifications: UnitNotifications;
  digestEnabled: boolean;
  notes: string | null;
  active: boolean;
  createdAt: string;
  settings?: CondoSettings;
  /** Tipo fixo dos medidores do condomínio (null = cada medidor tem o seu). */
  meterUtility?: 'water' | 'gas' | 'energy' | null;
  unitCount?: number;
  meterCount?: number;
  reservoirCount?: number;
  openAlerts?: number;
}

export type ContactRole = 'sindico' | 'subsindico' | 'administradora' | 'zelador' | 'conselho' | 'manutencao' | 'outro';

export interface CondoContact {
  id: string;
  condominiumId: string;
  name: string;
  role: ContactRole;
  email: string | null;
  phone: string | null;
  notifyAlerts: boolean;
  /** Quais alertas recebe: todos, só reservatórios ou só consumo/medidores. */
  alertTopics?: ContactAlertTopics;
  notifyDigest: boolean;
}

export type ContactAlertTopics = 'all' | 'reservoirs' | 'meters';

export interface Unit {
  id: string;
  condominiumId: string;
  block: string;
  number: string;
  label: string;
  externalCode: string | null;
  responsibleName: string | null;
  email: string | null;
  phone: string | null;
  notifyAlerts: boolean;
  notes: string | null;
  meters: Meter[];
  condominium?: Condominium;
}

export type PeriodStatus = 'ok' | 'parcial' | 'sem_leituras' | 'virada';

export interface CondoConsumptionRow {
  unitId: string;
  meterId: string;
  bloco: string;
  unidade: string;
  codigo_unidade: string | null;
  responsavel: string | null;
  medidor: string;
  tipo: string;
  leitura_inicial: number | null;
  data_leitura_inicial: string | null;
  leitura_final: number | null;
  data_leitura_final: string | null;
  consumo: number | null;
  unidade_medida: string;
  situacao: PeriodStatus;
  participacao_pct: number | null;
  /** Medidor geral do condomínio: fora da soma e da participação das unidades. */
  medidor_geral: boolean;
  /** Trocas de medidor no período; o consumo já soma os aparelhos. */
  trocas?: MeterSwap[];
}

export interface CondoConsumption {
  condominium: { id: string; name: string; externalCode: string | null };
  period: { from: string; to: string };
  totals: { tipo: string; unidade: string; total: number }[];
  mainTotals: { tipo: string; unidade: string; total: number }[];
  rows: CondoConsumptionRow[];
}

export interface UnitMeterPeriod {
  meterId: string;
  code: string;
  name: string;
  utility: string;
  unit: string;
  initial: { time: string; value: number } | null;
  final: { time: string; value: number } | null;
  consumption: number | null;
  status: PeriodStatus;
  replacements?: MeterSwap[];
  series: { time: string; consumption: number }[];
}

export interface UnitConsumption {
  unit: Pick<Unit, 'id' | 'label' | 'block' | 'number' | 'externalCode' | 'responsibleName'>;
  condominium: { id: string; name: string };
  period: { from: string; to: string; bucket: string };
  meters: UnitMeterPeriod[];
}

export interface NotificationEntry {
  id: string;
  channel: 'email' | 'webhook' | 'push';
  kind: string;
  recipient: string;
  recipientName: string | null;
  subject: string;
  status: 'sent' | 'failed' | 'skipped';
  detail: string | null;
  createdAt: string;
}

export interface CondoAlert {
  id: string;
  severity: Severity;
  status: AlertStatus;
  message: string;
  value: number | null;
  source: string | null;
  triggeredAt: string;
  resolvedAt: string | null;
  deviceId: string | null;
  deviceName: string;
  unitId: string | null;
  unitLabel: string | null;
  reservoirId?: string | null;
}

export interface MeterSettings {
  ignoreLeak?: boolean;
  ignoreAnomaly?: boolean;
  /** Medidor geral do condomínio (fora da soma das unidades; usado no balanço). */
  mainMeter?: boolean;
}

export type DigestSection = 'consumption' | 'leaks' | 'anomalies' | 'reservoirs' | 'alerts';

export interface CondoSettings {
  digest?: Partial<Record<DigestSection, boolean>>;
  leakMinLitersPerHour?: number;
  anomalyHighPercent?: number;
  anomalyLowPercent?: number;
  waterTariff?: number;
  energyTariff?: number;
  gasTariff?: number;
}

export const DEFAULT_CONDO_SETTINGS = { leakMinLitersPerHour: 1, anomalyHighPercent: 50, anomalyLowPercent: 30 } as const;

// ---------------------------------------------------------------- análises
export type Utility = 'water' | 'energy' | 'gas';
export type RankFlag = 'alto' | 'subiu' | 'vazamento' | 'sem_leitura';

export interface AnalysisRankRow {
  meterId: string;
  deviceId: string;
  code: string;
  name: string;
  unitId: string | null;
  unitLabel: string | null;
  condominiumId: string | null;
  condominium: string | null;
  total: number | null;
  previous: number | null;
  variationPercent: number | null;
  share: number | null;
  dailyAverage: number | null;
  nightBase: number | null;
  flags: RankFlag[];
}

export interface AnalysisCondoRow {
  id: string;
  name: string;
  units: number;
  meters: number;
  total: number;
  previous: number;
  variationPercent: number | null;
  perUnitDaily: number | null;
  tariff: number | null;
  cost: number | null;
  mainTotal: number | null;
  unaccounted: number | null;
  unaccountedPercent: number | null;
  billingDay: number;
}

export interface AnalysisReservoir {
  reservoirId: string;
  name: string;
  capacityLiters: number;
  minLevelPercent: number;
  levelPercent: number | null;
  status: 'esvaziando' | 'enchendo' | 'estavel' | 'sem_dados';
  hoursToMinimum: number | null;
  avgLevel: number | null;
  minLevel: number | null;
  maxLevel: number | null;
  hoursBelowMin: number | null;
  timeBelowMinPercent: number | null;
  refills: number | null;
  outflowLitersPerDay: number | null;
  inflowLitersPerDay: number | null;
}

export interface Analysis {
  generatedAt: string;
  period: { from: string; to: string; days: number };
  previousPeriod: { from: string; to: string };
  scope: { condominiumId: string | null; utility: Utility; unit: string };
  kpis: {
    total: number;
    previousTotal: number;
    variationPercent: number | null;
    dailyAverage: number | null;
    perUnitDaily: number | null;
    peakDay: { date: string; value: number } | null;
    cost: number | null;
    leakLossDaily: number;
    metersTotal: number;
    metersReporting: number;
    mainMeters: number;
  };
  forecast: {
    cycleStart: string;
    cycleEnd: string;
    billingDay: number;
    toDate: number;
    recentDailyAverage: number | null;
    projected: number | null;
    elapsedDays: number;
    totalDays: number;
  };
  daily: { date: string; value: number | null; previous: number | null; avg7: number | null }[];
  hourlyProfile: { hour: number; weekday: number | null; weekend: number | null }[];
  heatmap: { dow: number; hour: number; value: number }[];
  nightFlow: { date: string; value: number }[];
  hourlyWindow: { from: string; to: string };
  ranking: AnalysisRankRow[];
  condominiums: AnalysisCondoRow[];
  reservoirs: AnalysisReservoir[];
}

/** Configuração de um local da Metam, lida na hora (tela "Configurar na Metam"). */
export interface MetamRule {
  id: number;
  description: string;
  severity: string | null;
  active: boolean;
  type: string | null;
  widgetId: number | null;
  reservoirType: string | null;
  conditions: { field: string; type: string; value: number | null; tolerance: number | null }[];
  timeWithoutCommunication: number | null;
  toleranceSeconds: number | null;
  notifyVia: string | null;
  notifiedUserIds: number[];
  allowedDays: string[];
}

export interface MetamConfig {
  connectionId: string;
  locationId: number;
  locationDeviceId: string;
  locationName: string;
  imei: string;
  equipmentId: number | null;
  clientId: number | null;
  hasRelay: boolean;
  relays: { channel: number; on: boolean; name: string | null; outputId: number | null }[];
  inputs: { id: number; channel: number; description: string | null; unit: string | null; minValue: number | null; maxValue: number | null; reservoirHeight: number | null; capacityLiters: number | null; deviceId: string | null }[];
  rules: MetamRule[];
  users: { id: number; name: string; email: string | null; type: string | null }[];
  contacts: { id: number; name: string | null; email: string | null; mobilePhone: string | null; phone: string | null }[];
  supervisoryIds: number[];
  permissions: { module: string; actions: string[] }[];
  actionLog: { at: string; by: string; action: string; [k: string]: unknown }[];
}

export type LeadStatus = 'novo' | 'em_contato' | 'proposta' | 'fechado' | 'descartado';

/** Pedido de orçamento recebido pelo site institucional. */
export interface Lead {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  profile: string;
  city: string | null;
  units: number | null;
  condominiums?: number | null;
  measurementTypes?: string[];
  utilities: string[];
  message: string | null;
  source: string | null;
  status: LeadStatus;
  notes: string | null;
  createdAt: string;
}

// ---- Padrão de consumo por dispositivo ----
export interface PatternStats {
  n: number;
  q10: number;
  q25: number;
  median: number;
  q75: number;
  q90: number;
  activeShare?: number;
}
export type PatternDayType = 'weekday' | 'weekend';
export interface DevicePatternProfile {
  status: 'learning' | 'adapting' | 'ready';
  validDays: number;
  requiredDays: number;
  firstDay: string | null;
  lastDay: string | null;
  adaptedSince: string | null;
  change: 'up' | 'down' | null;
  scale: number;
  hourly: Record<PatternDayType, PatternStats[]>;
  cumulative: Record<PatternDayType, PatternStats[]>;
  daily: Record<PatternDayType, PatternStats>;
  night: PatternStats | null;
  level?: PatternStats[] | null;
}
export interface PatternReason {
  check: 'hour_high' | 'day_high' | 'day_low' | 'night' | 'idle' | 'level_low';
  score: number;
  value: number;
  expected: number;
  limit: number;
  hour?: number;
  hours?: number;
  text: string;
}
export interface DevicePatternView {
  deviceId: string;
  kind: 'meter' | 'reservoir';
  unit: string;
  timezone: string;
  requirements: { minDays: number; minHoursPerDay: number; windowDays: number; halfLifeDays: number; minDaysAfterChange: number };
  learnedAt: string | null;
  pattern: DevicePatternProfile | null;
  evaluation: { score: number; reasons: PatternReason[]; evaluatedAt: string } | null;
  recent: { t: string; value: number }[];
  recentLevels: { t: string; value: number }[];
}

/** Comparação de consumo entre dias (hora a hora) ou períodos (dia a dia): GET /admin/reports/compare. */
export interface ComparePeriod {
  from: string;
  to: string;
  start: string;
  end: string;
  days: number;
  complete: boolean;
  slots: { key: string; value: number | null }[];
  total: number | null;
  sameTime: number | null;
  dailyAverage: number | null;
  peak: { key: string; value: number } | null;
  itemsWithData: number;
  variationPercent: number | null;
}

export interface CompareItemRef {
  id: string;
  name: string;
  code: string | null;
  condominiumId: string | null;
  condominium: string | null;
  unitLabel: string | null;
  mainMeter: boolean;
}

export interface CompareResult {
  kind: 'meter' | 'reservoir';
  utility: 'water' | 'energy' | 'gas' | null;
  unit: string;
  bucket: 'hour' | 'day';
  timezone: string;
  firstComplete: boolean;
  completedSlots: number;
  periods: ComparePeriod[];
  items: (CompareItemRef & { totals: (number | null)[]; sameTime: (number | null)[]; variationPercent: number | null })[];
  available: CompareItemRef[];
}

// ---- Painel "Ao vivo" ----
export interface LiveFeedItem {
  time: string;
  receivedAt: string;
  deviceId: string;
  deviceName: string;
  externalId: string;
  kind: DeviceKind;
  metric: string;
  value: number;
  unit: string | null;
  connectionId: string;
  connectionName: string;
  providerCode: string;
  meterName: string | null;
  unitLabel: string | null;
  condominiumName: string | null;
}

export type LiveSourceMode = 'pull' | 'batch' | 'mqtt' | 'webhook';
export type LiveSourceState = 'receiving' | 'stale' | 'error' | 'disabled' | 'waiting';

export interface LiveSource {
  id: string;
  name: string;
  providerCode: string;
  providerName: string;
  enabled: boolean;
  modes: LiveSourceMode[];
  lastSyncAt: string | null;
  lastError: string | null;
  health?: ProviderHealth | null;
  mqtt: { connected: boolean; messages: number; lastMessageAt: string | null; refusedTopics: string[] } | null;
  lastFileAt: string | null;
  lastFileError: string | null;
  devices: number;
  devicesOnline: number;
  devicesOffline: number;
  lastReceivedAt: string | null;
  lastReadingTime: string | null;
  received1h: number;
  received24h: number;
  state: LiveSourceState;
}

export interface LiveDeviceLatest {
  deviceId: string;
  deviceName: string;
  externalId: string;
  kind: DeviceKind;
  status: DeviceStatus;
  lastSeenAt: string | null;
  connectionId: string;
  connectionName: string;
  providerCode: string;
  meterName: string | null;
  unitLabel: string | null;
  condominiumName: string | null;
  lastReceivedAt: string | null;
  lastReadingTime: string | null;
  metrics: { metric: string; value: number; unit: string | null; time: string; receivedAt: string }[];
}

export interface LiveRefreshResult {
  connectionId: string;
  name: string;
  mode: LiveSourceMode;
  ok: boolean;
  readings: number;
  message: string;
}

export interface AuditChange {
  field: string;
  from?: unknown;
  to?: unknown;
  /** Senha, chave ou credencial: só se sabe que mudou. */
  secret?: boolean;
}

/** Linha do histórico de alterações; count > 1 = vários registros na mesma operação. */
export interface AuditItem {
  id: string;
  at: string;
  requestId: string | null;
  actorId: string | null;
  actorName: string;
  actorEmail: string | null;
  actorSupport: boolean;
  ip: string | null;
  action: 'create' | 'update' | 'delete' | 'action';
  entity: string;
  entityId: string | null;
  entityName: string | null;
  condominiumId: string | null;
  label: string | null;
  changes: AuditChange[];
  count: number;
}

// ---------------------------------------------------------------- leitura em campo
export type FieldStatus = 'accepted' | 'review' | 'rejected';
export type FieldOccurrence = 'no_access' | 'broken' | 'unreadable' | 'not_found' | 'leak' | 'other';

export interface FieldCondo {
  id: string;
  name: string;
  address: string | null;
  city: string | null;
  meters: number;
  /** Medidores já lidos no ciclo atual. */
  done: number;
  cycleStart: string;
}

export interface FieldMeter {
  id: string;
  code: string;
  name: string;
  utility: Utility;
  unit: string;
  mainMeter: boolean;
  unitId: string;
  block: string;
  unitLabel: string;
  previous: { value: number; time: string } | null;
  dailyAverage: number | null;
  current: { value: number | null; readAt: string; status: FieldStatus; occurrence: FieldOccurrence | null } | null;
}

export interface FieldSettings {
  requirePhoto: boolean;
  saveLocation: boolean;
  aiReading: boolean;
  /** Toda leitura do morador passa por conferência. */
  reviewSelf: boolean;
}

/** Período de autoleitura de um condomínio e o link de cada unidade. */
export interface SelfReadingStatus {
  period: { openedAt: string; closesAt: string; open: boolean } | null;
  units: { id: string; label: string; responsibleName: string | null; phone: string | null; token: string | null; meters: number; done: number }[];
}

/** O que a página do morador recebe pelo link. */
export interface SelfReadingInfo {
  brand: FieldPackage['brand'];
  condominiumName: string;
  unitLabel: string;
  open: boolean;
  closesAt: string | null;
  meters: {
    id: string;
    code: string;
    utility: Utility;
    unit: string;
    previous: { value: number; time: string } | null;
    dailyAverage: number | null;
    sent: { value: number | null; readAt: string } | null;
  }[];
}

/** GET /admin/field/settings inclui a cota de fotos por IA. */
export interface FieldSettingsInfo extends FieldSettings {
  ai: { limit: number; used: number };
}

export interface FieldAiReading {
  value: number | null;
  confidence: 'high' | 'medium' | 'low';
  reason: string | null;
}

export interface FieldPackage {
  condominium: { id: string; name: string; address: string | null; city: string | null };
  /** Marca do condomínio (ou da empresa), com o logo embutido. */
  brand: Pick<Brand, 'productName' | 'logoUrl' | 'primaryColor'>;
  cycleStart: string;
  generatedAt: string;
  settings: FieldSettings;
  meters: FieldMeter[];
}

export interface NewFieldReading {
  id: string;
  meterId: string;
  value?: number;
  readAt: string;
  occurrence?: FieldOccurrence;
  note?: string;
  photo?: string;
  latitude?: number;
  longitude?: number;
}

export interface FieldReading {
  id: string;
  meterId: string;
  unitId: string | null;
  condominiumId: string;
  source: 'reader' | 'resident';
  value: number | null;
  originalValue: number | null;
  readAt: string;
  receivedAt: string;
  previousValue: number | null;
  previousAt: string | null;
  telemetryValue: number | null;
  occurrence: FieldOccurrence | null;
  note: string | null;
  issues: string[];
  status: FieldStatus;
  /** Entrou no histórico do medidor (medidor com telemetria só confere). */
  applied: boolean;
  hasPhoto: boolean;
  readerName: string | null;
  latitude: number | null;
  longitude: number | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  aiStatus: 'pending' | 'running' | 'done' | 'failed' | null;
  ai: FieldAiReading | null;
  meterCode: string;
  utility: Utility;
  unit: string;
  condominiumName: string;
  unitLabel: string | null;
}

// ------------------------------------------------------------------ e-mail de envio
export type MailMode = 'platform' | 'domain' | 'smtp';

export interface MailDnsRecord {
  type: string;
  name: string;
  value: string;
  priority?: number;
  status: string;
}

export interface MailSettings {
  isPlatform: boolean;
  mode: MailMode;
  platform: { ready: boolean; address: string | null };
  domainAvailable: boolean;
  smtp: { host: string; port: number; user: string; from: string; hasPassword: boolean } | null;
  domain: { from: string; name: string; status: string; verified: boolean; records: MailDnsRecord[] } | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface StorageConnection {
  id: string;
  name: string;
  tenant: string;
  provider: string;
  devices: number;
  readings: number;
  readingsLastDay: number;
  oldest: string | null;
  enabled: boolean;
  rawDays: number;
  startsAt: string | null;
  cleanedUntil: string | null;
  lastRunAt: string | null;
  removedTotal: number;
  lastError: string | null;
}

export interface StorageOverview {
  databaseBytes: number;
  readingsBytes: number;
  hotBytes: number | null;
  compressedBytes: number | null;
  minRawDays: number;
  connections: StorageConnection[];
}

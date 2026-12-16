import { AlertSeverity, Metrics } from '../../../../common/enums.js';
import { deepMerge } from '../tim/spc-settings.js';

/**
 * Integração com a plataforma Metam (monitoramento de reservatórios, cisternas e afins).
 * Documentação (Swagger, exige login): https://backend.metam.com.br/api/docs
 *
 * A API é a mesma usada pelo painel da Metam: login com e-mail e senha de um usuário da
 * plataforma (POST /api/auth/login) devolve um JWT, enviado como Bearer nas consultas.
 * Cada "local de instalação" (installation_location) tem um equipamento (IMEI) com entradas
 * analógicas (sensores de nível, pressão...) e digitais (pulsos de hidrômetro, boias, bombas).
 *
 * Tudo aqui pode ser sobrescrito por conexão em `connection.settings` (mesclagem profunda).
 */

/** Como converter a unidade de uma entrada analógica numa métrica do SigmaPi. */
export interface MetamUnitRule {
  metric: string;
  /** Multiplica o valor (ex.: metros -> centímetros = 100). */
  factor?: number;
  /** Unidade gravada na leitura (sem valor = a unidade original da Metam). */
  unit?: string;
}

export interface MetamSettings {
  baseUrl?: string;
  /**
   * Fuso das datas da Metam. As datas do último envio vêm sem fuso ("16/12/2026 00:42:14"),
   * no horário local da revenda. Vazio = usa o fuso da revenda informado pela própria Metam.
   */
  timezone: string;
  endpoints: {
    login: string;
    refresh: string;
    /** Lista paginada de locais com o último envio de cada equipamento. */
    locations: string;
    /** Detalhe do último envio de um local ({id} = installation_location_id). */
    locationDetail: string;
    /** Alertas recebidos (disparados pelas regras configuradas na Metam). */
    alerts: string;
    /** Fuso da revenda (ex.: { "timezone": "America/Sao_Paulo" }). */
    timezone: string;
    /** Saúde do serviço (GET, sem login). Vazio = sem consulta. */
    health: string;
    /** Supervisórios (painéis) da Metam: lista e detalhe com os widgets de reservatório. */
    supervisories: string;
    supervisoryDetail: string;
    /** Cadastro do equipamento ({imei}): fabricante, modelo, relé, manutenção. */
    equipment: string;
    /** Configuração das entradas analógicas ({imei}): faixa, altura e capacidade do reservatório. */
    analogInputs: string;
    /** Regras de alerta configuradas na Metam. */
    alertRules: string;
    /** Alertas recebidos de um local ({id}), com a data em que normalizaram. */
    locationAlerts: string;
    /** Histórico de envios de um local ({id}) entre start_date_hour e end_date_hour. */
    events: string;
  };
  /** Reservatórios a partir dos widgets de reservatório do supervisório da Metam. */
  reservoirs: {
    /** Atualiza capacidade, altura e faixas dos reservatórios ligados aos sensores da Metam. */
    sync: boolean;
    /** Cria no SigmaPi os reservatórios que existem na Metam e ainda não foram cadastrados. */
    autoCreate: boolean;
  };
  /** Dias de histórico trazidos na primeira coleta (ou depois de uma parada longa). 0 = não traz. */
  backfillDays: number;
  /** Só estes locais (installation_location_id) e/ou clientes (client_id). Vazio = todos do usuário. */
  filters: { locations: number[]; clients: number[] };
  /** Unidade da entrada analógica (minúsculas, sem espaços) -> métrica. */
  unitMetrics: Record<string, MetamUnitRule>;
  /** Unidades (da entrada digital) que indicam volume e o fator para m³. */
  volumeUnits: Record<string, number>;
  /** Severidade da Metam (minúsculas) -> criticidade no SigmaPi. */
  alertSeverity: Record<string, AlertSeverity>;
  /** Importar os alertas da Metam como alarmes do provedor. */
  importAlerts: boolean;
  limits: {
    pollIntervalMinutes: number;
    /** Máximo de chamadas à API por coleta (o servidor da Metam limita a 15 por janela). */
    maxRequestsPerRun: number;
    minRequestIntervalMs: number;
    timeoutMs: number;
    /** Itens por página na listagem de locais e de alertas. */
    pageSize: number;
    /** Páginas de alertas lidas por coleta, no máximo. */
    maxAlertPages: number;
    /** De quantas em quantas horas reler cadastros que mudam pouco (equipamento, entradas, regras). */
    configRefreshHours: number;
    /** Supervisórios lidos por coleta, no máximo. */
    maxSupervisories: number;
    /** Chamadas de histórico por coleta (cada uma cobre até 1 dia de um local). */
    maxHistoryCallsPerRun: number;
  };
}

const level = (factor = 1): MetamUnitRule => ({ metric: Metrics.LEVEL_CM, factor, unit: 'cm' });
const pressure: MetamUnitRule = { metric: Metrics.PRESSURE };

export const METAM_DEFAULTS: MetamSettings = {
  baseUrl: process.env.METAM_BASE_URL ?? 'https://backend.metam.com.br/api',
  timezone: '',
  endpoints: {
    login: '/auth/login',
    refresh: '/auth/refresh-token',
    locations: '/last-report/',
    locationDetail: '/last-report/{id}',
    alerts: '/location/received-alerts',
    timezone: '/settings/resale-timezone',
    health: '/healthy_check',
    supervisories: '/supervisory/',
    supervisoryDetail: '/supervisory/{id}',
    equipment: '/equipment/{imei}',
    analogInputs: '/equipment/{imei}/analogic-input',
    alertRules: '/alert',
    locationAlerts: '/location/{id}/received-alerts',
    events: '/last-report/list-event/{id}',
  },
  reservoirs: { sync: true, autoCreate: true },
  backfillDays: 3,
  filters: { locations: [], clients: [] },
  unitMetrics: {
    '%': { metric: Metrics.LEVEL_PERCENT, unit: '%' },
    cm: level(1),
    mm: level(0.1),
    m: level(100),
    mca: level(100),
    'm.c.a': level(100),
    'm.c.a.': level(100),
    bar: pressure,
    psi: pressure,
    kpa: pressure,
    mpa: pressure,
    'kgf/cm²': pressure,
    'kgf/cm2': pressure,
    '°c': { metric: Metrics.TEMPERATURE, unit: '°C' },
    'ºc': { metric: Metrics.TEMPERATURE, unit: '°C' },
    c: { metric: Metrics.TEMPERATURE, unit: '°C' },
    'm³/h': { metric: Metrics.FLOW, unit: 'm³/h' },
    'm3/h': { metric: Metrics.FLOW, unit: 'm³/h' },
    'l/h': { metric: Metrics.FLOW, factor: 0.001, unit: 'm³/h' },
    'l/s': { metric: Metrics.FLOW, factor: 3.6, unit: 'm³/h' },
    'l/min': { metric: Metrics.FLOW, factor: 0.06, unit: 'm³/h' },
  },
  volumeUnits: { 'm³': 1, m3: 1, l: 0.001, litros: 0.001, lts: 0.001 },
  alertSeverity: {
    critical: AlertSeverity.CRITICAL,
    critica: AlertSeverity.CRITICAL,
    high: AlertSeverity.CRITICAL,
    alta: AlertSeverity.CRITICAL,
    medium: AlertSeverity.WARNING,
    media: AlertSeverity.WARNING,
    warning: AlertSeverity.WARNING,
    low: AlertSeverity.INFO,
    baixa: AlertSeverity.INFO,
    info: AlertSeverity.INFO,
  },
  importAlerts: true,
  limits: {
    pollIntervalMinutes: 5,
    maxRequestsPerRun: 30,
    minRequestIntervalMs: 4000,
    timeoutMs: 30000,
    pageSize: 100,
    maxAlertPages: 2,
    configRefreshHours: 6,
    maxSupervisories: 10,
    maxHistoryCallsPerRun: 4,
  },
};

export function resolveMetamSettings(custom: Record<string, unknown> | undefined): MetamSettings {
  return deepMerge(METAM_DEFAULTS, custom ?? {});
}

/** Normaliza a unidade para procurar nas tabelas: minúsculas, sem espaços. */
export function unitKey(u: unknown): string {
  return String(u ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

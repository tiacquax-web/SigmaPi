import type { FieldOccurrence, AlertCondition, DeviceKind, DeviceStatus, Role, Severity } from './types';

const nf = (digits: number) =>
  new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: digits });

export function num(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return nf(digits).format(v);
}

/** 1234567 → "1,2 mi"; 12345 → "12,3 mil". */
export function compact(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(v);
}

/** Tamanho em disco: 1,2 GB. */
export function bytes(v: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = v < 1 ? 0 : Math.min(Math.floor(Math.log10(v) / 3), units.length - 1);
  return `${num(v / 1000 ** i, i < 3 ? 0 : 1)} ${units[i]}`;
}

export function pct(v: number | null | undefined, digits = 0): string {
  return v === null || v === undefined ? '—' : `${num(v, digits)}%`;
}

export function dateTime(v: string | Date | null | undefined): string {
  if (!v) return '—';
  return new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

export function time(v: string | Date | null | undefined, seconds = false): string {
  if (!v) return '—';
  return new Date(v).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: seconds ? '2-digit' : undefined });
}

/** "há 3 min", "há 2 h", "há 5 dias". */
export function ago(v: string | Date | null | undefined, now = Date.now()): string {
  if (!v) return 'nunca';
  const s = Math.max(0, Math.round((now - new Date(v).getTime()) / 1000));
  if (s < 45) return 'agora';
  const m = Math.round(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return `há ${d} ${d === 1 ? 'dia' : 'dias'}`;
}

/** Horas em texto: 0,5 → "30 min"; 30 → "1 dia e 6 h". */
export function hours(h: number | null | undefined): string {
  if (h === null || h === undefined) return '—';
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 24) return `${num(h, 1)} h`;
  const d = Math.floor(h / 24);
  const r = Math.round(h - d * 24);
  return `${d} ${d === 1 ? 'dia' : 'dias'}${r ? ` e ${r} h` : ''}`;
}

export function liters(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return v >= 10000 ? `${num(v / 1000, 1)} m³` : `${num(v, 0)} L`;
}

export const kindLabel: Record<DeviceKind, string> = {
  meter: 'Medidor',
  reservoir: 'Reservatório',
  gateway: 'Gateway',
  other: 'Outro',
};

export const statusLabel: Record<DeviceStatus, string> = {
  online: 'Online',
  offline: 'Offline',
  unknown: 'Sem dados',
};

export const severityLabel: Record<Severity, string> = {
  info: 'Informativo',
  warning: 'Atenção',
  critical: 'Crítico',
};

export const alertStatusLabel = { open: 'Aberto', acknowledged: 'Reconhecido', resolved: 'Resolvido' } as const;

export const roleLabel: Record<Role, string> = {
  reader: 'Leiturista',
  viewer: 'Leitura',
  operator: 'Operador',
  admin: 'Administrador',
};

export const conditionLabel: Record<AlertCondition, string> = {
  gt: 'maior que',
  gte: 'maior ou igual a',
  lt: 'menor que',
  lte: 'menor ou igual a',
  eq: 'igual a',
  neq: 'diferente de',
  no_data: 'sem dados por (s)',
};

export const metricLabel: Record<string, string> = {
  volume: 'Volume acumulado',
  flow: 'Vazão',
  energy: 'Energia acumulada',
  power: 'Potência',
  level_cm: 'Nível (cm)',
  level_percent: 'Nível (%)',
  pressure: 'Pressão',
  temperature: 'Temperatura',
  battery: 'Bateria',
  signal: 'Sinal',
  consumption_today: 'Consumo do dia (por medidor)',
  condo_consumption_today: 'Consumo do dia (condomínio inteiro)',
  reservoir_band: 'Faixa do reservatório',
  pattern_score: 'Fora do padrão do dispositivo',
};

export const metricUnit: Record<string, string> = {
  volume: 'm³',
  flow: 'm³/h',
  energy: 'kWh',
  power: 'kW',
  level_cm: 'cm',
  level_percent: '%',
  pressure: 'bar',
  temperature: '°C',
  battery: '%',
  signal: 'dBm',
  consumption_today: 'm³',
  condo_consumption_today: 'm³',
};

/** Regras calculadas a partir do consumo (avaliadas a cada 5 minutos). */
export const CONSUMPTION_METRICS = ['consumption_today', 'condo_consumption_today'];

/** Sensibilidade das regras de padrão (limite da métrica pattern_score). */
export const PATTERN_SENSITIVITY = [
  { threshold: 1.5, label: 'Alta', hint: 'avisa com desvios menores' },
  { threshold: 2, label: 'Normal', hint: 'recomendada' },
  { threshold: 3, label: 'Baixa', hint: 'só desvios grandes' },
];

export function patternSensitivityText(threshold: number) {
  const s = PATTERN_SENSITIVITY.find((x) => x.threshold === threshold);
  return s ? `sensibilidade ${s.label.toLowerCase()}` : `sensibilidade ${num(threshold, 1)}`;
}

export const utilityLabel = { water: 'Água', energy: 'Energia', gas: 'Gás' } as const;

export function metricName(m: string) {
  return metricLabel[m] ?? m;
}

/** Faixas do reservatório na ordem da métrica reservoir_band (0 a 4). */
export const RESERVOIR_BAND_LABELS = ['Crítico', 'Baixo (abaixo do mínimo)', 'Normal', 'Alto (acima do máximo)', 'Transbordo'] as const;

/** Opções prontas para regras de faixa do reservatório: condição + valor. */
export const RESERVOIR_BAND_CHOICES: { key: string; label: string; condition: 'lte' | 'gte'; threshold: number }[] = [
  { key: 'lte1', label: 'Abaixo do mínimo do reservatório (baixo ou crítico)', condition: 'lte', threshold: 1 },
  { key: 'lte0', label: 'Abaixo do nível crítico do reservatório', condition: 'lte', threshold: 0 },
  { key: 'gte3', label: 'Acima do máximo do reservatório (alto ou transbordo)', condition: 'gte', threshold: 3 },
  { key: 'gte4', label: 'Na faixa de transbordo do reservatório', condition: 'gte', threshold: 4 },
];

export function reservoirBandText(condition: string, threshold: number) {
  return RESERVOIR_BAND_CHOICES.find((c) => c.condition === condition && c.threshold === threshold)?.label ?? `Faixa ${condition} ${RESERVOIR_BAND_LABELS[threshold] ?? threshold}`;
}

export const alertTopicsLabel = {
  all: 'Todos os alertas',
  reservoirs: 'Só reservatórios',
  meters: 'Só consumo e medidores',
} as const;

export const contactRoleLabel = {
  sindico: 'Síndico(a)',
  subsindico: 'Subsíndico(a)',
  administradora: 'Administradora',
  zelador: 'Zelador(a)',
  conselho: 'Conselho',
  manutencao: 'Manutenção',
  outro: 'Outro',
} as const;

export const periodStatusLabel = {
  ok: 'OK',
  parcial: 'Parcial',
  sem_leituras: 'Sem leituras',
  virada: 'Conferir',
} as const;

export const periodStatusHelp = {
  ok: 'Leituras no início e no fim do período.',
  parcial: 'O medidor começou a enviar depois do início do período; o consumo conta a partir da primeira leitura.',
  sem_leituras: 'Não há leituras do medidor neste período.',
  virada: 'A leitura final é menor que a inicial (virada do medidor ou troca não registrada). Se o medidor foi trocado, use "Trocar medidor".',
} as const;

export const notificationKindLabel: Record<string, string> = {
  'account.password_reset': 'Link para criar nova senha',
  'account.password_changed': 'Aviso de senha alterada',
  'alert.opened': 'Alerta',
  'alert.updated': 'Alerta atualizado',
  'condominium.digest': 'Resumo diário',
  'insight.leak_suspected': 'Suspeita de vazamento',
  'condominium.consumption_report': 'Relatório de consumo',
  'resident.invite': 'Convite do morador',
  'resident.goal': 'Meta de consumo do morador',
  'billing.slip': 'Filipeta',
  'billing.report': 'Fechamento da cobrança',
  test: 'Teste de e-mail',
};

export function date(v: string | Date | null | undefined): string {
  if (!v) return '—';
  return new Date(v).toLocaleDateString('pt-BR');
}

/** Data local (AAAA-MM-DD) para campos <input type="date">. */
export function inputDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const fieldOccurrenceLabel: Record<FieldOccurrence, string> = {
  no_access: 'Sem acesso ao medidor',
  unreadable: 'Visor ilegível ou embaçado',
  broken: 'Medidor quebrado ou parado',
  not_found: 'Medidor não encontrado',
  leak: 'Vazamento no local',
  other: 'Outro motivo',
};

export const fieldIssueLabel: Record<string, string> = {
  lower: 'Menor que a leitura anterior',
  above_next: 'Maior que uma leitura posterior',
  too_high: 'Consumo muito acima do normal',
  no_change: 'Sem consumo desde a última leitura',
  no_photo: 'Sem foto',
  no_device: 'Feita antes da troca do medidor',
  self_reading: 'Enviada pelo morador',
  ai_mismatch: 'Foto mostra outro número',
  ai_unreadable: 'IA não conseguiu ler a foto',
};

/** m3 → m³. */
export const unitText = (u: string) => (u === 'm3' ? 'm³' : u);

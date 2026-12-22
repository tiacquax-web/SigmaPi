import type { PushSeverity, PushTopic } from './push-subscription.entity.js';

/** Alerta já com o contexto necessário para decidir quem recebe e montar o texto. */
export interface PushAlert {
  id: string;
  severity: string;
  message: string;
  condominiumId: string | null;
  condominiumName: string | null;
  /** Unidade ou reservatório. */
  place: string | null;
  fromReservoir: boolean;
  /** Unidade avisada, quando o alerta interessa a quem mora nela (consumo, vazamento). */
  residentUnitId?: string | null;
}

export interface PushTarget {
  minSeverity: PushSeverity;
  topics: PushTopic;
  /** Condomínios de quem tem acesso restrito (síndico, administradora). null = todos. */
  condominiumIds: string[] | null;
  /** Unidades em que a pessoa mora hoje. */
  unitIds?: string[];
}

export interface PushMessage {
  title: string;
  body: string;
  /** Avisos com a mesma tag se substituem no aparelho. */
  tag: string;
  url: string;
  icon: string;
  badge: string;
  urgent: boolean;
}

/** Acima disso, os alertas da mesma leva viram um aviso só, para não encher o celular. */
export const MAX_SEPARATE = 3;

const RANK: Record<string, number> = { info: 1, warning: 2, critical: 3 };
const LABEL: Record<string, string> = { critical: 'Crítico', warning: 'Atenção', info: 'Informativo' };

/** Alerta da casa da pessoa, e não de um condomínio que ela administra. */
const isHome = (t: PushTarget, a: PushAlert) => !!a.residentUnitId && !!t.unitIds?.includes(a.residentUnitId);

export function wantsPush(t: PushTarget, a: PushAlert): boolean {
  if (t.condominiumIds && !isHome(t, a) && (!a.condominiumId || !t.condominiumIds.includes(a.condominiumId))) return false;
  if ((RANK[a.severity] ?? 1) < (RANK[t.minSeverity] ?? 1)) return false;
  if (t.topics === 'reservoirs') return a.fromReservoir;
  if (t.topics === 'meters') return !a.fromReservoir;
  return true;
}

const METRIC: Record<string, [label: string, unit: string]> = {
  volume: ['volume', 'm³'],
  flow: ['vazão', 'm³/h'],
  energy: ['energia', 'kWh'],
  power: ['potência', 'kW'],
  level_cm: ['nível', 'cm'],
  level_percent: ['nível', '%'],
  pressure: ['pressão', 'bar'],
  temperature: ['temperatura', '°C'],
  battery: ['bateria', '%'],
  signal: ['sinal', 'dBm'],
};
const LIMIT: Record<string, string> = { '>': 'acima de', '≥': 'a partir de', '<': 'abaixo de', '≤': 'até', '=': 'igual a', '≠': 'diferente de' };

/** Troca o trecho técnico das regras ("level_percent = 10 (< 20)") por texto de gente: "nível em 10% (alerta abaixo de 20%)". */
export function friendly(message: string): string {
  return message.replace(/(\w+) = (-?[\d.]+) \(([<>≤≥=≠]) (-?[\d.]+)\)$/, (all, metric: string, value: string, op: string, limit: string) => {
    const m = METRIC[metric];
    if (!m) return all;
    const n = (v: string) => `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}${m[1] === '%' ? '' : ' '}${m[1]}`;
    return `${m[0]} em ${n(value)} (alerta ${LIMIT[op]} ${n(limit)})`;
  });
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Monta os avisos de uma leva para um aparelho: um por alerta ou, se forem muitos, um resumo. */
export function buildMessages(t: PushTarget, alerts: PushAlert[], icons: { icon: string; badge: string }): PushMessage[] {
  const mine = alerts.filter((a) => wantsPush(t, a));
  if (!mine.length) return [];
  // Quem é restrito não tem a tela Alertas: abre o condomínio do alerta (a inicial, se só tem um).
  const url = t.condominiumIds ? '/' : '/alertas';
  const several = (t.condominiumIds?.length ?? 0) > 1;
  if (mine.length <= MAX_SEPARATE) {
    return mine.map((a) => ({
      title: cut([LABEL[a.severity] ?? a.severity, a.condominiumName].filter(Boolean).join(' · '), 80),
      body: cut(a.place && !a.message.includes(a.place) ? `${a.place}: ${friendly(a.message)}` : friendly(a.message), 300),
      tag: `alert-${a.id}`,
      url: t.condominiumIds && isHome(t, a) && !t.condominiumIds.includes(a.condominiumId ?? '') ? '/morador' : several ? `/condominios/${a.condominiumId}` : url,
      urgent: a.severity === 'critical',
      ...icons,
    }));
  }
  const critical = mine.filter((a) => a.severity === 'critical').length;
  const condos = [...new Set(mine.map((a) => a.condominiumName).filter((n): n is string => !!n))];
  const where = condos.length > 3 ? `${condos.slice(0, 3).join(', ')} e mais ${condos.length - 3}` : condos.join(', ');
  return [
    {
      title: `${mine.length} novos alertas${critical ? ` (${critical} ${critical === 1 ? 'crítico' : 'críticos'})` : ''}`,
      body: cut(where || friendly(mine[0].message), 300),
      tag: `alerts-${mine[0].id}`,
      url,
      urgent: critical > 0,
      ...icons,
    },
  ];
}

/** Serviços de push dos navegadores. O endereço vem do aparelho, então só estes são aceitos. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /\.push\.apple\.com$/];

export function isPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && !u.username && PUSH_HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
}

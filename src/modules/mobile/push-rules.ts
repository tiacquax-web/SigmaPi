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
}

export interface PushTarget {
  minSeverity: PushSeverity;
  topics: PushTopic;
  /** Usuário restrito a um condomínio (síndico). */
  condominiumId: string | null;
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

export function wantsPush(t: PushTarget, a: PushAlert): boolean {
  if (t.condominiumId && t.condominiumId !== a.condominiumId) return false;
  if ((RANK[a.severity] ?? 1) < (RANK[t.minSeverity] ?? 1)) return false;
  if (t.topics === 'reservoirs') return a.fromReservoir;
  if (t.topics === 'meters') return !a.fromReservoir;
  return true;
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Monta os avisos de uma leva para um aparelho: um por alerta ou, se forem muitos, um resumo. */
export function buildMessages(t: PushTarget, alerts: PushAlert[], icons: { icon: string; badge: string }): PushMessage[] {
  const mine = alerts.filter((a) => wantsPush(t, a));
  if (!mine.length) return [];
  // O síndico não tem a tela Alertas: abre direto o condomínio dele.
  const url = t.condominiumId ? '/' : '/alertas';
  if (mine.length <= MAX_SEPARATE) {
    return mine.map((a) => ({
      title: cut([LABEL[a.severity] ?? a.severity, a.condominiumName].filter(Boolean).join(' · '), 80),
      body: cut(a.place && !a.message.includes(a.place) ? `${a.place}: ${a.message}` : a.message, 300),
      tag: `alert-${a.id}`,
      url,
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
      body: cut(where || mine[0].message, 300),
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

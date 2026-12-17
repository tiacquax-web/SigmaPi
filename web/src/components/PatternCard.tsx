import { useQuery } from '@tanstack/react-query';
import { Activity, CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Area, Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../lib/api';
import { dateTime, num } from '../lib/format';
import type { DevicePatternView, PatternDayType } from '../lib/types';
import { Card, Segmented, Spinner } from './ui';

const axis = { stroke: 'var(--axis)', tick: { fill: 'var(--ink-3)', fontSize: 11 }, tickLine: false, axisLine: false } as const;

/** Água em m³ aparece em litros (mais fácil de ler por hora). */
function display(unit: string) {
  if (unit === 'm3') return { k: 1000, label: 'L', digits: 0 };
  if (unit === 'L') return { k: 1, label: 'L', digits: 0 };
  return { k: 1, label: unit, digits: 2 };
}

function localInfo(t: Date, tz: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', hourCycle: 'h23', weekday: 'short' })
      .formatToParts(t)
      .map((x) => [x.type, x.value]),
  );
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, type: (p.weekday === 'Sat' || p.weekday === 'Sun' ? 'weekend' : 'weekday') as PatternDayType };
}

const fmtDay = (d: string) => d.split('-').reverse().slice(0, 2).join('/');

/**
 * Padrão aprendido do dispositivo: faixa normal de cada hora, o consumo de hoje por cima
 * e o que está fora do padrão agora.
 */
export function PatternCard({ deviceId, title }: { deviceId: string; title?: string }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['pattern', deviceId],
    queryFn: () => api.get<DevicePatternView>(`/admin/patterns/devices/${deviceId}`),
    refetchInterval: 5 * 60_000,
    retry: false,
  });
  const today = useMemo(() => (data ? localInfo(new Date(), data.timezone) : null), [data]);
  const [type, setType] = useState<PatternDayType | null>(null);
  const [help, setHelp] = useState(false);

  if (isLoading) return <Card title={title ?? 'Padrão de consumo'}><Spinner /></Card>;
  if (error || !data || !today) return null;
  const p = data.pattern;
  const u = display(data.unit);
  const dayType = type ?? today.type;
  const isReservoir = data.kind === 'reservoir';

  const todayByHour = new Map<number, number>();
  for (const r of data.recent) {
    const li = localInfo(new Date(r.t), data.timezone);
    if (li.day === today.day) todayByHour.set(li.hour, r.value);
  }
  const rows = p
    ? p.hourly[dayType].map((s, h) => ({
        h: `${String(h).padStart(2, '0')}h`,
        band: [s.q25 * u.k, s.q75 * u.k],
        median: s.median * u.k,
        limit: (s.q75 + 2 * Math.max(s.q75 - s.q25, p.scale)) * u.k,
        today: dayType === today.type && todayByHour.has(h) ? todayByHour.get(h)! * u.k : undefined,
      }))
    : [];

  const statusLine = !p ? (
    <span>Ainda não analisado. O padrão é calculado toda madrugada.</span>
  ) : p.status === 'learning' ? (
    <Progress done={p.validDays} total={p.requiredDays} label={`Aprendendo o padrão: ${p.validDays} de ${p.requiredDays} dias com leituras completas. Os alertas de padrão começam quando completar.`} />
  ) : p.status === 'adapting' ? (
    <Progress
      done={p.validDays}
      total={p.requiredDays}
      label={`O consumo ${p.change === 'up' ? 'subiu' : 'caiu'} de patamar desde ${fmtDay(p.adaptedSince!)}. Reaprendendo: ${p.validDays} de ${p.requiredDays} dias no novo padrão.`}
    />
  ) : (
    <span>
      Padrão pronto, com {p.validDays} dias analisados{p.adaptedSince ? ` desde a mudança de ${fmtDay(p.adaptedSince)}` : ` (${fmtDay(p.firstDay!)} a ${fmtDay(p.lastDay!)})`}. Dia normal:{' '}
      <b>{num(p.daily.weekday.median * u.k, u.digits)} {u.label}</b> em dias úteis e <b>{num(p.daily.weekend.median * u.k, u.digits)} {u.label}</b> no fim de semana.
    </span>
  );

  const reasons = data.evaluation?.reasons ?? [];
  return (
    <Card
      title={
        <span className="inline-flex items-center gap-2">
          <Activity size={15} /> {title ?? (isReservoir ? 'Padrão de consumo da caixa' : 'Padrão de consumo')}
        </span>
      }
      actions={
        <div className="flex items-center gap-2">
          {p && p.status !== 'learning' && (
            <Segmented
              value={dayType}
              onChange={setType}
              options={[
                { value: 'weekday', label: 'Dias úteis' },
                { value: 'weekend', label: 'Fim de semana' },
              ]}
            />
          )}
          <button className="text-ink-3 hover:text-ink" title="Como funciona" onClick={() => setHelp((v) => !v)}>
            <Info size={16} />
          </button>
        </div>
      }
    >
      <div className="mb-3 text-sm text-ink-2">{statusLine}</div>

      {help && (
        <div className="mb-4 space-y-1.5 rounded-lg bg-surface-2 px-4 py-3 text-xs text-ink-2">
          <p>
            O SigmaPi aprende o comportamento de cada {isReservoir ? 'caixa' : 'medidor'} com o histórico dos últimos {data.requirements.windowDays} dias, separado por hora do dia, dias úteis e
            fim de semana{isReservoir ? '. Na caixa, o consumo é a saída de água estimada pela queda do nível (o enchimento pela bomba não conta).' : '.'}
          </p>
          <p>
            Mínimo para desenhar o padrão: {data.requirements.minDays} dias com pelo menos {data.requirements.minHoursPerDay} horas medidas. Dias com falha de comunicação não contam.
          </p>
          <p>
            Ele se adapta sozinho: os dias recentes pesam mais (um dia de {data.requirements.halfLifeDays} dias atrás vale metade de ontem). Se o consumo mudar de patamar por vários dias seguidos
            (morador novo, reforma, imóvel vazio), o padrão recomeça a partir da mudança e volta a alertar depois de {data.requirements.minDaysAfterChange} dias.
          </p>
          <p>
            Avisa quando: uma hora fica bem acima do normal daquele horário, o acumulado do dia passa do habitual, há consumo contínuo de madrugada fora do comum, fica horas sem consumo em
            horários que sempre têm consumo{isReservoir ? ' ou o nível está abaixo do habitual para o horário' : ''}. A sensibilidade é ajustada na regra “Consumo fora do padrão”.
          </p>
        </div>
      )}

      {p && p.status !== 'learning' && (
        <>
          {reasons.length ? (
            <ul className="mb-4 space-y-1.5">
              {reasons.map((r) => (
                <li key={r.check} className="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-sm">
                  <TriangleAlert size={15} className="mt-0.5 shrink-0 text-warning" />
                  <span>{r.text.charAt(0).toUpperCase() + r.text.slice(1)}</span>
                </li>
              ))}
            </ul>
          ) : (
            data.evaluation && (
              <div className="mb-4 flex items-center gap-2 text-sm text-good-ink">
                <CheckCircle2 size={15} /> Dentro do padrão (avaliado {dateTime(data.evaluation.evaluatedAt)})
              </div>
            )
          )}
          <ResponsiveContainer width="100%" height={240}>
            <ComposedChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--grid)" vertical={false} />
              <XAxis dataKey="h" interval={2} {...axis} />
              <YAxis width={52} tickFormatter={(v) => num(v, u.digits)} {...axis} />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const d = payload[0].payload as (typeof rows)[number];
                  return (
                    <div className="card px-3 py-2 text-xs">
                      <div className="mb-1 text-ink-3">{d.h}</div>
                      <div>
                        Normal: {num(d.band[0], u.digits)} a {num(d.band[1], u.digits)} {u.label}
                      </div>
                      <div>
                        Típico: {num(d.median, u.digits)} {u.label}
                      </div>
                      {d.today !== undefined && (
                        <div className="font-semibold">
                          Hoje: {num(d.today, u.digits)} {u.label}
                        </div>
                      )}
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Area name="Faixa normal" dataKey="band" stroke="none" fill="var(--s1)" fillOpacity={0.15} isAnimationActive={false} activeDot={false} />
              <Line name="Típico" dataKey="median" stroke="var(--s1)" strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line name="Limite do alerta" dataKey="limit" stroke="var(--warning)" strokeDasharray="4 4" strokeWidth={1.5} dot={false} isAnimationActive={false} />
              {dayType === today.type && <Bar name="Hoje" dataKey="today" fill="var(--s2)" radius={[3, 3, 0, 0]} barSize={10} isAnimationActive={false} />}
            </ComposedChart>
          </ResponsiveContainer>
          <div className="mt-1 text-[11px] text-ink-3">Consumo por hora em {u.label}. Limite do alerta na sensibilidade normal.</div>
        </>
      )}
    </Card>
  );
}

function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  return (
    <div>
      <div>{label}</div>
      <div className="mt-2 h-1.5 rounded-full bg-surface-3">
        <div className="h-1.5 rounded-full bg-[var(--s1)]" style={{ width: `${Math.min(100, (done / Math.max(total, 1)) * 100)}%` }} />
      </div>
    </div>
  );
}

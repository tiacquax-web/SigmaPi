import { useQuery } from '@tanstack/react-query';
import { Droplet, Gauge, TrendingDown, Waves } from 'lucide-react';
import { Link } from 'react-router';
import { Card, Empty, PageHeader, Spinner, Tag } from '../components/ui';
import { api } from '../lib/api';
import { hours, num, pct } from '../lib/format';
import { useMeters } from '../lib/queries';
import type { ConsumptionAnomaly, LeakSuspect, ReservoirForecast } from '../lib/types';

const u = (unit: string) => (unit === 'm3' ? 'm³' : unit);

export function InsightsPage() {
  const leaks = useQuery({ queryKey: ['leaks'], queryFn: () => api.get<LeakSuspect[]>('/admin/insights/leaks'), refetchInterval: 600_000 });
  const anomalies = useQuery({ queryKey: ['anomalies'], queryFn: () => api.get<ConsumptionAnomaly[]>('/admin/insights/consumption-anomalies'), refetchInterval: 300_000 });
  const fc = useQuery({ queryKey: ['forecast'], queryFn: () => api.get<ReservoirForecast[]>('/admin/insights/reservoir-forecast'), refetchInterval: 60_000 });
  const { data: meters } = useMeters();
  const deviceOf = new Map((meters ?? []).map((m) => [m.id, m.deviceId]));
  const falling = (fc.data ?? []).filter((f) => f.status === 'esvaziando').sort((a, b) => (a.hoursToMinimum ?? 1e9) - (b.hoursToMinimum ?? 1e9));
  const lossDay = (leaks.data ?? []).reduce((s, l) => s + l.estimatedDailyLoss, 0);

  return (
    <>
      <PageHeader title="Insights" subtitle="O que merece atenção, calculado automaticamente a partir das leituras." />
      <div className="mb-4 grid grid-cols-1 gap-4 md:grid-cols-3">
        <Highlight icon={<Droplet size={18} />} tone="critical" label="Suspeitas de vazamento" value={leaks.data?.length ?? '—'} hint={leaks.data?.length ? `Perda estimada de ${num(lossDay, 2)} m³ por dia (${num(lossDay * 30, 1)} m³/mês)` : 'Nenhum consumo contínuo de madrugada'} />
        <Highlight icon={<Gauge size={18} />} tone="warning" label="Consumo fora do padrão hoje" value={anomalies.data?.length ?? '—'} hint="Comparado à média do mesmo dia da semana nas últimas 4 semanas" />
        <Highlight icon={<Waves size={18} />} tone="accent" label="Reservatórios esvaziando" value={falling.length} hint={falling[0]?.hoursToMinimum ? `${falling[0].name} atinge o mínimo em ${hours(falling[0].hoursToMinimum)}` : 'Nenhum risco de falta de água previsto'} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Suspeita de vazamento" bodyClass="p-0">
          <p className="border-b border-line px-5 py-3 text-xs text-ink-2">Medidores que registraram consumo em todas as horas da madrugada (2h às 5h) nas últimas 3 noites. É o sinal clássico de vazamento ou torneira aberta.</p>
          {leaks.isLoading ? (
            <Spinner />
          ) : !leaks.data?.length ? (
            <Empty title="Nenhuma suspeita agora" />
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Medidor</th>
                  <th className="text-right">Mínimo noturno</th>
                  <th className="text-right">Perda estimada/dia</th>
                </tr>
              </thead>
              <tbody>
                {leaks.data.map((l) => (
                  <tr key={l.meterId}>
                    <td>
                      <MeterLink deviceId={deviceOf.get(l.meterId)} label={l.code} />
                      <div className="text-xs text-ink-3">{l.consumerUnit ?? l.name}</div>
                    </td>
                    <td className="tabular text-right">
                      {num(l.minNightHourly * 1000, 1)} <span className="text-xs text-ink-3">L/h</span>
                    </td>
                    <td className="tabular text-right font-medium text-critical">
                      {num(l.estimatedDailyLoss * 1000, 0)} <span className="text-xs font-normal text-ink-3">L</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card title="Consumo fora do padrão (hoje)" bodyClass="p-0">
          <p className="border-b border-line px-5 py-3 text-xs text-ink-2">Consumo de hoje até agora comparado à média do mesmo período no mesmo dia da semana. Acima de 1,5× ou abaixo de 0,3× aparece aqui.</p>
          {anomalies.isLoading ? (
            <Spinner />
          ) : !anomalies.data?.length ? (
            <Empty title="Todos os medidores dentro do padrão" />
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Medidor</th>
                  <th className="text-right">Hoje</th>
                  <th className="text-right">Normal</th>
                  <th className="text-right">Variação</th>
                </tr>
              </thead>
              <tbody>
                {anomalies.data.map((a) => (
                  <tr key={a.meterId}>
                    <td>
                      <MeterLink deviceId={deviceOf.get(a.meterId)} label={a.code} />
                      <div className="text-xs text-ink-3">{a.name}</div>
                    </td>
                    <td className="tabular text-right">
                      {num(a.today, 2)} {u(a.unit)}
                    </td>
                    <td className="tabular text-right text-ink-2">
                      {num(a.baseline, 2)} {u(a.unit)}
                    </td>
                    <td className="text-right">
                      <Tag tone={a.type === 'acima_do_normal' ? 'muted' : 'accent'}>
                        {a.type === 'acima_do_normal' ? '▲' : '▼'} {num(a.ratio, 2)}×
                      </Tag>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <Card className="mt-4" title="Autonomia dos reservatórios" bodyClass="p-0">
        <p className="border-b border-line px-5 py-3 text-xs text-ink-2">Tendência do nível nas últimas 6 horas (regressão linear) e previsão de quando atinge o mínimo e quando esvazia, se nada mudar.</p>
        {fc.isLoading ? (
          <Spinner />
        ) : !fc.data?.length ? (
          <Empty title="Nenhum reservatório com sensor" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Reservatório</th>
                  <th className="text-right">Nível</th>
                  <th className="text-right">Tendência</th>
                  <th className="text-right">Atinge o mínimo em</th>
                  <th className="text-right">Esvazia em</th>
                  <th>Situação</th>
                </tr>
              </thead>
              <tbody>
                {[...fc.data].sort((a, b) => (a.hoursToMinimum ?? 1e9) - (b.hoursToMinimum ?? 1e9)).map((f) => (
                  <tr key={f.reservoirId}>
                    <td className="font-medium">{f.name}</td>
                    <td className="tabular text-right">{pct(f.levelPercent, 1)}</td>
                    <td className="tabular text-right">
                      {f.trendPercentPerHour === null ? '—' : `${f.trendPercentPerHour > 0 ? '+' : ''}${num(f.trendPercentPerHour, 2)}%/h`}
                      {f.trendLitersPerHour !== null && <div className="text-xs text-ink-3">{num(f.trendLitersPerHour, 0)} L/h</div>}
                    </td>
                    <td className={`tabular text-right ${f.hoursToMinimum !== null && f.hoursToMinimum < 6 ? 'font-semibold text-critical' : ''}`}>{hours(f.hoursToMinimum)}</td>
                    <td className="tabular text-right">{hours(f.hoursToEmpty)}</td>
                    <td>
                      <span className="inline-flex items-center gap-1 text-xs">
                        {f.status === 'esvaziando' && <TrendingDown size={13} className="text-serious" />}
                        {{ esvaziando: 'Esvaziando', enchendo: 'Enchendo', estavel: 'Estável', sem_dados: 'Sem dados' }[f.status]}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function MeterLink({ deviceId, label }: { deviceId?: string | null; label: string }) {
  return deviceId ? (
    <Link className="font-medium hover:underline" to={`/dispositivos/${deviceId}`}>
      {label}
    </Link>
  ) : (
    <span className="font-medium">{label}</span>
  );
}

function Highlight({ icon, label, value, hint, tone }: { icon: React.ReactNode; label: string; value: React.ReactNode; hint: string; tone: 'critical' | 'warning' | 'accent' }) {
  const color = { critical: 'text-critical bg-critical/10', warning: 'text-warning bg-warning/10', accent: 'text-accent bg-accent-soft' }[tone];
  return (
    <div className="card flex gap-4 p-5">
      <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${color}`}>{icon}</div>
      <div>
        <div className="text-[13px] text-ink-2">{label}</div>
        <div className="mt-0.5 text-2xl font-semibold">{value}</div>
        <div className="mt-1 text-xs text-ink-3">{hint}</div>
      </div>
    </div>
  );
}

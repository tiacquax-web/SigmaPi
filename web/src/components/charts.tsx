import { Area, Bar, BarChart, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { num } from '../lib/format';

export interface TsPoint {
  t: number;
  v: number;
  min?: number;
  max?: number;
}

const axisProps = {
  stroke: 'var(--axis)',
  tick: { fill: 'var(--ink-3)', fontSize: 11 },
  tickLine: false,
  axisLine: false,
} as const;

function tickTime(spanMs: number) {
  return (t: number) => {
    const d = new Date(t);
    if (spanMs <= 36 * 3600_000) return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  };
}

function TipBox({ active, payload, unit, digits }: { active?: boolean; payload?: any[]; unit?: string; digits: number }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as TsPoint & { label?: string };
  return (
    <div className="card px-3 py-2 text-xs">
      <div className="mb-1 text-ink-3">{p.label ?? new Date(p.t).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</div>
      <div className="tabular text-sm font-semibold">
        {num(p.v, digits)} <span className="font-normal text-ink-2">{unit}</span>
      </div>
      {p.min !== undefined && p.max !== undefined && p.min !== p.max && (
        <div className="tabular mt-0.5 text-ink-2">
          mín. {num(p.min, digits)} · máx. {num(p.max, digits)}
        </div>
      )}
    </div>
  );
}

/** Série temporal com faixa mín./máx. e linhas de referência opcionais. */
export function TimeSeriesChart({
  data,
  unit,
  color = 'var(--s1)',
  height = 260,
  digits = 2,
  band = true,
  refLines = [],
  domain,
}: {
  data: TsPoint[];
  unit?: string;
  color?: string;
  height?: number;
  digits?: number;
  band?: boolean;
  refLines?: { y: number; label: string; tone: 'critical' | 'warning' }[];
  domain?: [number | 'auto', number | 'auto'];
}) {
  const span = data.length ? data[data.length - 1].t - data[0].t : 0;
  const rows = data.map((d) => ({ ...d, range: d.min !== undefined && d.max !== undefined ? [d.min, d.max] : undefined }));
  const gid = `g${Math.abs(color.split('').reduce((a, c) => a + c.charCodeAt(0), 0))}`;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.22} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="var(--grid)" vertical={false} />
        <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={tickTime(span)} minTickGap={40} {...axisProps} />
        <YAxis width={52} tickFormatter={(v) => num(v, 1)} domain={domain ?? ['auto', 'auto']} {...axisProps} />
        <Tooltip content={<TipBox unit={unit} digits={digits} />} cursor={{ stroke: 'var(--axis)', strokeDasharray: '3 3' }} />
        {band && <Area dataKey="range" stroke="none" fill={color} fillOpacity={0.1} isAnimationActive={false} activeDot={false} />}
        <Area dataKey="v" stroke="none" fill={`url(#${gid})`} isAnimationActive={false} activeDot={false} />
        <Line dataKey="v" stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--surface)' }} />
        {refLines.map((r) => (
          <ReferenceLine
            key={r.label}
            y={r.y}
            stroke={`var(--${r.tone})`}
            strokeDasharray="4 4"
            label={{ value: r.label, position: 'insideTopRight', fill: `var(--${r.tone})`, fontSize: 11 }}
          />
        ))}
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/** Barras de consumo por período. */
export function BarsChart({ data, unit, color = 'var(--s1)', height = 240, digits = 2 }: { data: { t: number; v: number; label?: string }[]; unit?: string; color?: string; height?: number; digits?: number }) {
  const span = data.length ? data[data.length - 1].t - data[0].t : 0;
  // Consumo pequeno (um apartamento por dia): com uma casa o eixo repetiria valores.
  const axisDigits = Math.max(0, ...data.map((d) => d.v)) < 1 ? 2 : 1;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap={2}>
        <CartesianGrid stroke="var(--grid)" vertical={false} />
        <XAxis dataKey="t" tickFormatter={tickTime(span)} minTickGap={30} {...axisProps} />
        <YAxis width={52} tickFormatter={(v) => num(v, axisDigits)} {...axisProps} />
        <Tooltip content={<TipBox unit={unit} digits={digits} />} cursor={{ fill: 'var(--surface-2)' }} />
        <Bar dataKey="v" fill={color} radius={[4, 4, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Barras horizontais (ranking), com rótulo e valor em texto. */
export function RankBars({ items, unit, digits = 1 }: { items: { label: string; value: number; sub?: string }[]; unit?: string; digits?: number }) {
  const max = Math.max(...items.map((i) => i.value), 0) || 1;
  return (
    <ul className="space-y-3">
      {items.map((i) => (
        <li key={i.label}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate">{i.label}</span>
            <span className="tabular shrink-0 font-medium">
              {num(i.value, digits)} <span className="text-xs font-normal text-ink-2">{unit}</span>
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-surface-3">
            <div className="h-1.5 rounded-full bg-[var(--s1)]" style={{ width: `${Math.max(2, (i.value / max) * 100)}%` }} />
          </div>
          {i.sub && <div className="mt-0.5 text-xs text-ink-3">{i.sub}</div>}
        </li>
      ))}
    </ul>
  );
}

/** Mini gráfico de linha (sem eixos) para cards. */
export function Sparkline({ values, color = 'var(--s1)', height = 36 }: { values: number[]; color?: string; height?: number }) {
  if (values.length < 2) return <div style={{ height }} />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const w = 120;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${height - 2 - ((v - min) / (max - min || 1)) * (height - 4)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

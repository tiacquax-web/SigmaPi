import { Bar, CartesianGrid, ComposedChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { num } from '../lib/format';

const axisProps = {
  stroke: 'var(--axis)',
  tick: { fill: 'var(--ink-3)', fontSize: 11 },
  tickLine: false,
  axisLine: false,
} as const;

/** Escala de exibição: água pequena vira litros (0,012 m³/h → 12 L/h). */
export function volumeScale(max: number, unit: string): { k: number; unit: string } {
  if (unit === 'm3' && max > 0 && max < 1) return { k: 1000, unit: 'L' };
  return { k: 1, unit: unit === 'm3' ? 'm³' : unit };
}

export type LegendItem = { label: string; color: string; kind: 'bar' | 'line' | 'dashed' };

export function SeriesLegend({ items }: { items: LegendItem[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-2">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          {i.kind === 'bar' ? (
            <span className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: i.color }} />
          ) : (
            <svg width="18" height="6" aria-hidden>
              <line x1="1" y1="3" x2="17" y2="3" stroke={i.color} strokeWidth="2" strokeLinecap="round" strokeDasharray={i.kind === 'dashed' ? '3 3' : undefined} />
            </svg>
          )}
          {i.label}
        </span>
      ))}
    </div>
  );
}

function shortDate(d: string) {
  const [, m, day] = d.split('-');
  return `${day}/${m}`;
}
const WEEKDAY = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
function weekday(d: string) {
  return WEEKDAY[new Date(`${d}T12:00:00`).getDay()];
}

/** Consumo por dia (barras), média de 7 dias (linha) e período anterior (tracejado), num eixo só. */
export function DailyCompareChart({ data, unit, height = 280 }: { data: { date: string; value: number | null; previous: number | null; avg7: number | null }[]; unit: string; height?: number }) {
  const max = Math.max(0, ...data.map((d) => Math.max(d.value ?? 0, d.previous ?? 0)));
  const sc = volumeScale(max, unit);
  const rows = data.map((d) => ({
    date: d.date,
    v: d.value === null ? null : d.value * sc.k,
    p: d.previous === null ? null : d.previous * sc.k,
    a: d.avg7 === null ? null : d.avg7 * sc.k,
  }));
  const many = data.length > 45;
  return (
    <>
      <div className="mb-3">
        <SeriesLegend
          items={[
            { label: 'Consumo do dia', color: 'var(--s1)', kind: 'bar' },
            { label: 'Média de 7 dias', color: 'var(--s2)', kind: 'line' },
            { label: 'Período anterior', color: 'var(--ink-3)', kind: 'dashed' },
          ]}
        />
      </div>
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap={many ? 1 : 2}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={24} {...axisProps} />
          <YAxis width={52} tickFormatter={(v) => num(v, 1)} {...axisProps} />
          <Tooltip
            cursor={{ fill: 'var(--surface-2)' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const r = payload[0].payload as (typeof rows)[number];
              return (
                <div className="card px-3 py-2 text-xs">
                  <div className="mb-1 text-ink-3">
                    {weekday(r.date)}, {shortDate(r.date)}
                  </div>
                  <TipRow color="var(--s1)" label="Consumo" value={r.v} unit={sc.unit} />
                  <TipRow color="var(--s2)" label="Média 7 dias" value={r.a} unit={sc.unit} />
                  <TipRow color="var(--ink-3)" label="Período anterior" value={r.p} unit={sc.unit} />
                </div>
              );
            }}
          />
          <Bar dataKey="v" fill="var(--s1)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          <Line dataKey="p" stroke="var(--ink-3)" strokeWidth={1.5} strokeDasharray="4 4" dot={false} isAnimationActive={false} connectNulls />
          <Line dataKey="a" stroke="var(--s2)" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--surface)' }} />
        </ComposedChart>
      </ResponsiveContainer>
      <div className="mt-1 text-right text-[11px] text-ink-3">em {sc.unit}</div>
    </>
  );
}

function TipRow({ color, label, value, unit }: { color: string; label: string; value: number | null; unit: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="inline-flex items-center gap-1.5 text-ink-2">
        <span className="inline-block h-2 w-2 rounded-full" style={{ background: color }} />
        {label}
      </span>
      <span className="tabular font-semibold">
        {num(value, 2)} <span className="font-normal text-ink-3">{unit}</span>
      </span>
    </div>
  );
}

/** Consumo médio por hora do dia: dias úteis x fim de semana. */
export function HourProfileChart({ data, unit, height = 240 }: { data: { hour: number; weekday: number | null; weekend: number | null }[]; unit: string; height?: number }) {
  const max = Math.max(0, ...data.map((d) => Math.max(d.weekday ?? 0, d.weekend ?? 0)));
  const sc = volumeScale(max, unit);
  const rows = data.map((d) => ({ hour: d.hour, wd: d.weekday === null ? null : d.weekday * sc.k, we: d.weekend === null ? null : d.weekend * sc.k }));
  return (
    <>
      <div className="mb-3">
        <SeriesLegend
          items={[
            { label: 'Dias úteis', color: 'var(--s1)', kind: 'line' },
            { label: 'Sábado e domingo', color: 'var(--s2)', kind: 'line' },
          ]}
        />
      </div>
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="hour" tickFormatter={(h) => `${h}h`} interval={2} {...axisProps} />
          <YAxis width={52} tickFormatter={(v) => num(v, 1)} {...axisProps} />
          <Tooltip
            cursor={{ stroke: 'var(--axis)', strokeDasharray: '3 3' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const r = payload[0].payload as (typeof rows)[number];
              return (
                <div className="card px-3 py-2 text-xs">
                  <div className="mb-1 text-ink-3">
                    {r.hour}h às {r.hour + 1}h
                  </div>
                  <TipRow color="var(--s1)" label="Dias úteis" value={r.wd} unit={`${sc.unit}/h`} />
                  <TipRow color="var(--s2)" label="Fim de semana" value={r.we} unit={`${sc.unit}/h`} />
                </div>
              );
            }}
          />
          <Line dataKey="wd" stroke="var(--s1)" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--surface)' }} />
          <Line dataKey="we" stroke="var(--s2)" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--surface)' }} />
        </LineChart>
      </ResponsiveContainer>
      <div className="mt-1 text-right text-[11px] text-ink-3">média em {sc.unit} por hora</div>
    </>
  );
}

const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0];
const DOW_LABEL = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

/** Mapa de calor dia da semana x hora (uma cor só, do claro ao escuro). */
export function WeekHeatmap({ data, unit }: { data: { dow: number; hour: number; value: number }[]; unit: string }) {
  const max = Math.max(0, ...data.map((d) => d.value));
  const sc = volumeScale(max, unit);
  const cell = new Map(data.map((d) => [`${d.dow}|${d.hour}`, d.value]));
  return (
    <div className="overflow-x-auto">
      <div className="grid min-w-[560px] gap-[2px]" style={{ gridTemplateColumns: '36px repeat(24, minmax(0, 1fr))' }}>
        <div />
        {Array.from({ length: 24 }, (_, h) => (
          <div key={h} className="pb-1 text-center text-[10px] text-ink-3">
            {h % 3 === 0 ? `${h}h` : ''}
          </div>
        ))}
        {DOW_ORDER.map((dow) => (
          <Row key={dow} dow={dow} cell={cell} max={max} sc={sc} />
        ))}
      </div>
      <div className="mt-3 flex items-center justify-end gap-2 text-[11px] text-ink-3">
        <span>menos</span>
        {[0.08, 0.3, 0.55, 0.8, 1].map((o) => (
          <span key={o} className="inline-block h-2.5 w-5 rounded-sm" style={{ background: `color-mix(in oklab, var(--s1) ${Math.round(o * 100)}%, var(--surface-2))` }} />
        ))}
        <span>mais</span>
      </div>
    </div>
  );
}

function Row({ dow, cell, max, sc }: { dow: number; cell: Map<string, number>; max: number; sc: { k: number; unit: string } }) {
  return (
    <>
      <div className="flex items-center text-[11px] text-ink-2">{DOW_LABEL[dow]}</div>
      {Array.from({ length: 24 }, (_, h) => {
        const v = cell.get(`${dow}|${h}`);
        const o = v === undefined || max <= 0 ? 0 : 0.08 + (v / max) * 0.92;
        return (
          <div
            key={h}
            className="h-6 rounded-[3px] transition-transform hover:scale-110 hover:outline hover:outline-1 hover:outline-[var(--ink-2)]"
            style={{ background: v === undefined ? 'var(--surface-2)' : `color-mix(in oklab, var(--s1) ${Math.round(o * 100)}%, var(--surface-2))` }}
            title={v === undefined ? `${DOW_LABEL[dow]} ${h}h: sem dados` : `${DOW_LABEL[dow]} ${h}h às ${h + 1}h: ${num(v * sc.k, 2)} ${sc.unit}/h em média`}
          />
        );
      })}
    </>
  );
}

/** Linha simples por dia (vazão mínima noturna). */
export function DailyLineChart({ data, unit, height = 220, color = 'var(--s3)' }: { data: { date: string; value: number }[]; unit: string; height?: number; color?: string }) {
  const max = Math.max(0, ...data.map((d) => d.value));
  const sc = volumeScale(max, unit);
  const rows = data.map((d) => ({ date: d.date, v: d.value * sc.k }));
  return (
    <>
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={24} {...axisProps} />
          <YAxis width={52} tickFormatter={(v) => num(v, 1)} domain={[0, 'auto']} {...axisProps} />
          <Tooltip
            cursor={{ stroke: 'var(--axis)', strokeDasharray: '3 3' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const r = payload[0].payload as (typeof rows)[number];
              return (
                <div className="card px-3 py-2 text-xs">
                  <div className="mb-1 text-ink-3">Madrugada de {shortDate(r.date)}</div>
                  <div className="tabular text-sm font-semibold">
                    {num(r.v, 2)} <span className="font-normal text-ink-2">{sc.unit}/h</span>
                  </div>
                </div>
              );
            }}
          />
          <Line dataKey="v" stroke={color} strokeWidth={2} dot={rows.length < 20 ? { r: 3, strokeWidth: 0, fill: color } : false} isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--surface)' }} />
        </LineChart>
      </ResponsiveContainer>
      <div className="mt-1 text-right text-[11px] text-ink-3">em {sc.unit} por hora</div>
    </>
  );
}

/** Barra de participação (0–100%). */
export function ShareBar({ value }: { value: number | null }) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-20 rounded-full bg-surface-3">
        <div className="h-1.5 rounded-full bg-[var(--s1)]" style={{ width: `${Math.min(100, Math.max(value ? 2 : 0, value ?? 0))}%` }} />
      </div>
      <span className="tabular w-11 text-right text-xs text-ink-2">{value === null ? '—' : `${num(value, 1)}%`}</span>
    </div>
  );
}

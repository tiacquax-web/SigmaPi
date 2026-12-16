import { useId, useMemo } from 'react';

export type TankShape = 'cilindro' | 'caixa' | 'cisterna';
export type TankFlow = 'enchendo' | 'esvaziando' | null;

export interface TankProps {
  /** Nível em % (0 a 100); null = sem leitura. */
  level: number | null;
  /** Nível mínimo seguro (%): abaixo disso, nível baixo. */
  min?: number;
  /** Nível máximo (%): acima disso, nível alto. */
  max?: number;
  /** Abaixo disso, crítico (%). */
  critical?: number | null;
  /** A partir disso, transbordo (%). */
  overflow?: number | null;
  /** Reserva de incêndio (%), desenhada no fundo. */
  fireReserve?: number | null;
  shape?: TankShape;
  /** Enchendo = água caindo do cano de entrada; esvaziando = saída aberta embaixo. */
  flow?: TankFlow;
  /** Sem comunicação: água parada e acinzentada. */
  offline?: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Mostra as marcas e os nomes das faixas ao lado (padrão: só nos tamanhos lg e xl). */
  marks?: boolean;
}

const SIZES = { sm: 58, md: 120, lg: 190, xl: 260 } as const;

// Área útil do desenho (unidades do SVG).
const X0 = 24;
const X1 = 156;
const TOP = 34;
const BOT = 236;
const H = BOT - TOP;
const W = X1 - X0;

/** Contorno interno do reservatório (onde fica a água), por formato. */
function bodyPath(shape: TankShape): string {
  if (shape === 'caixa') {
    // Caixa d'água de polietileno: tronco de cone, mais larga em cima.
    return `M ${X0} ${TOP} L ${X1} ${TOP} L ${X1 - 12} ${BOT - 6} Q ${X1 - 13} ${BOT} ${X1 - 20} ${BOT} L ${X0 + 20} ${BOT} Q ${X0 + 13} ${BOT} ${X0 + 12} ${BOT - 6} Z`;
  }
  if (shape === 'cisterna') {
    return `M ${X0} ${TOP} L ${X1} ${TOP} L ${X1} ${BOT - 10} Q ${X1} ${BOT} ${X1 - 10} ${BOT} L ${X0 + 10} ${BOT} Q ${X0} ${BOT} ${X0} ${BOT - 10} Z`;
  }
  // Cilindro vertical com fundo arredondado.
  return `M ${X0} ${TOP} L ${X1} ${TOP} L ${X1} ${BOT - 14} Q ${X1} ${BOT} ${X1 - 22} ${BOT + 1} Q ${(X0 + X1) / 2} ${BOT + 6} ${X0 + 22} ${BOT + 1} Q ${X0} ${BOT} ${X0} ${BOT - 14} Z`;
}

/** Onda periódica (período W/2) de 0 a 3W, para deslizar em laço. */
function wavePath(amp: number, depth: number): string {
  const p = W / 2;
  let d = `M ${-W} 0`;
  for (let x = -W; x < 2 * W; x += p) d += ` Q ${x + p / 4} ${-amp} ${x + p / 2} 0 T ${x + p} 0`;
  return `${d} L ${2 * W} ${depth} L ${-W} ${depth} Z`;
}

const clamp = (v: number) => Math.max(0, Math.min(100, v));
const yOf = (pctValue: number) => BOT - (clamp(pctValue) / 100) * H;

/**
 * Cores da água: sempre azul, qualquer que seja a faixa (alerta aparece no contorno e nas marcas).
 * Sem comunicação fica um azul mais apagado, nunca outra cor.
 */
function waterColors(offline: boolean) {
  return offline ? ['#8fb3d6', '#5d86b3', '#3f6894'] : ['#5fb8ff', '#1f7fe0', '#0b4fa8'];
}

/**
 * Reservatório desenhado em SVG com água de verdade: ondas em duas camadas se mexendo, bolhas
 * subindo, reflexo no vidro, marcas das faixas (crítico, mínimo, máximo, transbordo), reserva de
 * incêndio e, quando informado, água entrando pelo cano ou saindo pelo registro.
 */
export function Tank({ level, min = 20, max = 95, critical = null, overflow = null, fireReserve = null, shape = 'cilindro', flow = null, offline = false, size = 'md', marks }: TankProps) {
  const uid = useId().replace(/:/g, '');
  const showMarks = marks ?? (size === 'lg' || size === 'xl');
  const lv = level === null ? null : clamp(level);
  const band =
    lv === null ? 'unknown' : critical !== null && lv < critical ? 'critical' : lv < min ? 'low' : overflow !== null && lv >= overflow ? 'overflow' : lv > max ? 'high' : 'normal';
  const ring = band === 'critical' || band === 'overflow' ? 'var(--critical)' : band === 'low' || band === 'high' ? 'var(--warning)' : null;
  const [c1, c2, c3] = waterColors(offline);
  const waterTop = lv === null ? BOT : yOf(lv);
  const depth = BOT - waterTop + 12;
  const still = offline || lv === null;
  const viewW = showMarks ? 236 : 180;
  const px = SIZES[size];
  const bubbles = useMemo(
    () =>
      Array.from({ length: size === 'sm' ? 4 : 9 }, (_, i) => ({
        x: X0 + 14 + ((i * 37) % (W - 28)),
        r: 1.2 + ((i * 7) % 5) * 0.45,
        dur: 3.2 + ((i * 13) % 7) * 0.55,
        delay: -((i * 11) % 9) * 0.6,
        start: 0.35 + ((i * 17) % 10) / 16,
      })),
    [size],
  );
  const body = bodyPath(shape);
  const ticks = [0, 25, 50, 75, 100];
  const markList = [
    critical !== null ? { v: critical, label: 'Crítico', color: 'var(--critical)' } : null,
    { v: min, label: 'Mínimo', color: 'var(--warning)' },
    { v: max, label: 'Máximo', color: 'var(--warning)' },
    overflow !== null ? { v: overflow, label: 'Transbordo', color: 'var(--critical)' } : null,
  ]
    .filter((m): m is { v: number; label: string; color: string } => !!m)
    .sort((a, b) => b.v - a.v)
    .map((m) => ({ ...m, ly: yOf(m.v) }));
  // Nomes das faixas sem se sobrepor quando os valores são próximos (ex.: 95% e 98%).
  for (let i = 1; i < markList.length; i++) markList[i].ly = Math.max(markList[i].ly, markList[i - 1].ly + 12);

  return (
    <svg
      viewBox={`0 0 ${viewW} 262`}
      width={(px * viewW) / 180}
      height={(px * 262) / 180}
      className="tank shrink-0 overflow-visible"
      role="img"
      aria-label={lv === null ? 'Reservatório sem leitura' : `Reservatório com ${Math.round(lv)}% de nível`}
    >
      <defs>
        <clipPath id={`body-${uid}`}>
          <path d={body} />
        </clipPath>
        <linearGradient id={`water-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={c1} stopOpacity="0.95" />
          <stop offset="0.35" stopColor={c2} stopOpacity="0.95" />
          <stop offset="1" stopColor={c3} />
        </linearGradient>
        <linearGradient id={`glass-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#000" stopOpacity="0.22" />
          <stop offset="0.18" stopColor="#fff" stopOpacity="0.18" />
          <stop offset="0.32" stopColor="#fff" stopOpacity="0.04" />
          <stop offset="0.8" stopColor="#000" stopOpacity="0.06" />
          <stop offset="1" stopColor="#000" stopOpacity="0.28" />
        </linearGradient>
        <linearGradient id={`shell-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="var(--surface-3)" />
          <stop offset="0.25" stopColor="var(--surface)" />
          <stop offset="1" stopColor="var(--surface-3)" />
        </linearGradient>
        <pattern id={`fire-${uid}`} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="8" height="8" fill="rgba(220,60,61,0.12)" />
          <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(220,60,61,0.45)" strokeWidth="3" />
        </pattern>
        <pattern id={`earth-${uid}`} width="10" height="10" patternUnits="userSpaceOnUse">
          <rect width="10" height="10" fill="color-mix(in oklab, var(--surface-3) 70%, #8a6b4a)" />
          <circle cx="3" cy="3" r="1" fill="rgba(0,0,0,0.12)" />
          <circle cx="8" cy="7" r="0.8" fill="rgba(0,0,0,0.1)" />
        </pattern>
      </defs>

      {shape === 'cisterna' && (
        <>
          <rect x={X0 - 18} y={14} width={W + 36} height={TOP - 8} fill={`url(#earth-${uid})`} rx="3" />
          <line x1={X0 - 18} y1={14} x2={X1 + 18} y2={14} stroke="var(--good)" strokeWidth="3" strokeLinecap="round" />
        </>
      )}

      {/* Cano de entrada (em cima, à direita) e registro de saída (embaixo, à esquerda). */}
      <path d={`M ${X1 - 30} ${TOP - 4} V 10 H ${X1 + 22}`} fill="none" stroke="var(--axis)" strokeWidth="7" strokeLinejoin="round" />
      <path d={`M ${X0 - 2} ${BOT - 18} H ${X0 - 16} V ${BOT + 16}`} fill="none" stroke="var(--axis)" strokeWidth="6" strokeLinejoin="round" />

      {/* Casco */}
      <path d={body} fill={`url(#shell-${uid})`} stroke="var(--border-strong)" strokeWidth="3" />
      {shape !== 'cisterna' && <rect x={X0 - 6} y={TOP - 10} width={W + 12} height="12" rx="5" fill="var(--surface-3)" stroke="var(--border-strong)" strokeWidth="1.5" />}

      <g clipPath={`url(#body-${uid})`}>
        {/* Reserva de incêndio */}
        {fireReserve ? <rect x={X0} y={yOf(fireReserve)} width={W} height={BOT - yOf(fireReserve) + 8} fill={`url(#fire-${uid})`} /> : null}

        {/* Água: o grupo sobe e desce com o nível (com transição); as ondas deslizam em laço. */}
        {lv !== null && (
          <g className="tank-level" style={{ transform: `translateY(${waterTop}px)` }}>
            <g className={still ? undefined : 'tank-wave-back'}>
              <path d={wavePath(still ? 0 : 3.2, depth)} transform={`translate(${X0} 0)`} fill={c1} opacity="0.55" />
            </g>
            <g className={still ? undefined : 'tank-wave-front'}>
              <path d={wavePath(still ? 0 : 4.5, depth)} transform={`translate(${X0} 2)`} fill={`url(#water-${uid})`} />
            </g>
            {!still &&
              bubbles.map((b, i) => {
                const startY = Math.max(6, (BOT - waterTop) * b.start);
                return (
                  <circle
                    key={i}
                    className="tank-bubble"
                    cx={b.x}
                    cy={startY}
                    r={b.r}
                    fill="#fff"
                    style={{ ['--rise' as string]: `${-startY + 4}px`, animationDuration: `${b.dur}s`, animationDelay: `${b.delay}s` }}
                  />
                );
              })}
            {/* Brilho que passeia pela água */}
            {!still && (
              <g className="tank-caustic">
                <rect x={X0 - 40} y="10" width="26" height={depth} fill="#fff" opacity="0.07" transform="skewX(-18)" />
              </g>
            )}
          </g>
        )}

        {/* Água entrando pelo cano */}
        {flow === 'enchendo' && !still && (
          <g>
            <rect x={X1 - 33} y={TOP - 4} width="6" height={Math.max(0, waterTop - TOP + 6)} fill={c1} opacity="0.75" />
            {[0, 1, 2].map((i) => (
              <circle key={i} className="tank-drop" cx={X1 - 30} cy={TOP} r="2.4" fill={c1} style={{ ['--fall' as string]: `${Math.max(8, waterTop - TOP)}px`, animationDelay: `${-i * 0.33}s` }} />
            ))}
          </g>
        )}

        {/* Vidro: sombra lateral e reflexo */}
        <rect x={X0} y={TOP - 4} width={W} height={H + 12} fill={`url(#glass-${uid})`} />
        <rect x={X0 + 12} y={TOP + 8} width="7" height={H - 24} rx="3.5" fill="#fff" opacity="0.16" />
      </g>

      {/* Saída aberta */}
      {flow === 'esvaziando' && !still && (
        <g>
          {[0, 1, 2].map((i) => (
            <circle key={i} className="tank-drop" cx={X0 - 16} cy={BOT + 18} r="2.2" fill={c2} style={{ ['--fall' as string]: '18px', animationDelay: `${-i * 0.33}s` }} />
          ))}
        </g>
      )}

      {/* Régua à esquerda */}
      {size !== 'sm' &&
        ticks.map((t) => (
          <g key={t}>
            <line x1={X0 + 2} x2={X0 + (t % 50 === 0 ? 12 : 8)} y1={yOf(t)} y2={yOf(t)} stroke="rgba(255,255,255,0.75)" strokeWidth="1.5" />
            <line x1={X0 + 2} x2={X0 + (t % 50 === 0 ? 12 : 8)} y1={yOf(t) + 1} y2={yOf(t) + 1} stroke="rgba(0,0,0,0.18)" strokeWidth="1" />
          </g>
        ))}

      {/* Faixas */}
      {markList.map((m) => (
        <g key={m.label}>
          <line x1={X0} x2={X1} y1={yOf(m.v)} y2={yOf(m.v)} stroke={m.color} strokeWidth="1.5" strokeDasharray="5 4" opacity="0.85" />
          {showMarks && (
            <>
              <polyline points={`${X1},${yOf(m.v)} ${X1 + 6},${yOf(m.v)} ${X1 + 9},${m.ly}`} fill="none" stroke={m.color} strokeWidth="1.5" />
              <text x={X1 + 12} y={m.ly + 3.5} fontSize="10.5" fill="var(--ink-2)">
                {m.label} {Math.round(m.v)}%
              </text>
            </>
          )}
        </g>
      ))}

      {/* Nível em destaque */}
      {size !== 'sm' && (
        <text x={(X0 + X1) / 2} y={Math.min(BOT - 14, Math.max(TOP + 30, waterTop + (lv !== null && lv > 18 ? 30 : -12)))} textAnchor="middle" fontSize="26" fontWeight="650" fill={lv !== null && lv > 18 ? '#fff' : 'var(--ink)'} style={{ paintOrder: 'stroke', stroke: lv !== null && lv > 18 ? 'rgba(0,40,90,0.35)' : 'none', strokeWidth: 3 }} className="tabular">
          {lv === null ? '—' : `${Math.round(lv)}%`}
        </text>
      )}

      {/* Contorno de alerta pulsando */}
      {ring && <path d={body} fill="none" stroke={ring} strokeWidth="4" className="tank-alert" />}
    </svg>
  );
}

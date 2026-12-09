import clsx from 'clsx';

/** Reservatório desenhado: nível em água, faixas de mínimo e máximo. */
export function Tank({ level, min = 20, max = 95, size = 'md' }: { level: number | null; min?: number; max?: number; size?: 'sm' | 'md' | 'lg' }) {
  const h = size === 'sm' ? 64 : size === 'lg' ? 180 : 110;
  const w = size === 'sm' ? 44 : size === 'lg' ? 120 : 76;
  const lv = level ?? 0;
  const tone = level === null ? 'var(--ink-3)' : lv < min ? 'var(--critical)' : lv > max ? 'var(--warning)' : 'var(--s1)';
  return (
    <div className={clsx('relative shrink-0 overflow-hidden rounded-[10px] border-2 border-line-strong bg-surface-2')} style={{ width: w, height: h }}>
      <div
        className="absolute inset-x-0 bottom-0 transition-[height] duration-700 ease-out"
        style={{ height: `${lv}%`, background: `linear-gradient(180deg, color-mix(in oklab, ${tone} 80%, white) 0%, ${tone} 100%)`, opacity: 0.85 }}
      >
        <svg className="absolute -top-[5px] left-0 w-[200%] animate-[wave_6s_linear_infinite]" height="8" viewBox="0 0 200 8" preserveAspectRatio="none">
          <path d="M0 4 Q 12.5 0 25 4 T 50 4 T 75 4 T 100 4 T 125 4 T 150 4 T 175 4 T 200 4 V 8 H 0 Z" fill={`color-mix(in oklab, ${tone} 80%, white)`} />
        </svg>
      </div>
      <div className="absolute inset-x-0 border-t border-dashed border-critical/70" style={{ bottom: `${min}%` }} />
      <div className="absolute inset-x-0 border-t border-dashed border-warning/70" style={{ bottom: `${max}%` }} />
      <style>{'@keyframes wave{from{transform:translateX(0)}to{transform:translateX(-50%)}}'}</style>
    </div>
  );
}

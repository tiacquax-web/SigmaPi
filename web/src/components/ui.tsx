import clsx from 'clsx';
import { CircleAlert, CircleCheck, Info, Loader2, TriangleAlert, X } from 'lucide-react';
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { alertStatusLabel, severityLabel, statusLabel } from '../lib/format';
import type { AlertStatus, DeviceStatus, Severity } from '../lib/types';

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-2">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 print:hidden">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className, bodyClass }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={clsx('card', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          {actions}
        </header>
      )}
      <div className={clsx(bodyClass ?? 'p-5')}>{children}</div>
    </section>
  );
}

export function StatTile({ label, value, unit, hint, icon, tone, onClick }: { label: string; value: ReactNode; unit?: string; hint?: ReactNode; icon?: ReactNode; tone?: 'good' | 'warning' | 'critical'; onClick?: () => void }) {
  const body = (
    <>
      <div className="flex items-center justify-between text-ink-2">
        <span className="text-[13px] font-medium">{label}</span>
        {icon && <span className={clsx('opacity-80', tone === 'critical' && 'text-critical', tone === 'warning' && 'text-warning', tone === 'good' && 'text-good')}>{icon}</span>}
      </div>
      <div className="mt-3 flex items-baseline gap-1.5">
        <span className="text-[30px] font-semibold leading-none tracking-tight">{value}</span>
        {unit && <span className="text-sm text-ink-2">{unit}</span>}
      </div>
      {hint && <div className="mt-2 text-xs text-ink-2">{hint}</div>}
    </>
  );
  if (onClick)
    return (
      <button type="button" onClick={onClick} className="card relative block w-full overflow-hidden p-5 text-left transition hover:border-accent/60 hover:bg-white/[0.02] focus-visible:outline-2 focus-visible:outline-accent">
        {body}
      </button>
    );
  return <div className="card relative overflow-hidden p-5">{body}</div>;
}

const statusTone: Record<DeviceStatus, string> = { online: 'text-good', offline: 'text-critical', unknown: 'text-ink-3' };
export function StatusPill({ status }: { status: DeviceStatus }) {
  return (
    <span className={clsx('inline-flex items-center gap-1.5 text-xs font-medium', statusTone[status])}>
      <span className={clsx('h-1.5 w-1.5 rounded-full bg-current', status === 'online' && 'live-dot')} />
      <span className="text-ink-2">{statusLabel[status]}</span>
    </span>
  );
}

const sevStyle: Record<Severity, string> = {
  critical: 'bg-critical/15 text-critical',
  warning: 'bg-warning/15 text-warning',
  info: 'bg-accent-soft text-accent',
};
const sevIcon: Record<Severity, ReactNode> = {
  critical: <CircleAlert size={13} />,
  warning: <TriangleAlert size={13} />,
  info: <Info size={13} />,
};
export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium', sevStyle[severity])}>
      {sevIcon[severity]}
      {severityLabel[severity]}
    </span>
  );
}

export function AlertStatusBadge({ status }: { status: AlertStatus }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium',
        status === 'open' && 'bg-critical/10 text-critical',
        status === 'acknowledged' && 'bg-warning/10 text-warning',
        status === 'resolved' && 'bg-good/10 text-good-ink',
      )}
    >
      {status === 'resolved' && <CircleCheck size={13} />}
      {alertStatusLabel[status]}
    </span>
  );
}

export function Tag({ children, tone }: { children: ReactNode; tone?: 'accent' | 'good' | 'muted' | 'warning' }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium',
        tone === 'accent' && 'bg-accent-soft text-accent',
        tone === 'warning' && 'bg-warning/15 text-warning',
        tone === 'good' && 'bg-good/10 text-good-ink',
        (!tone || tone === 'muted') && 'bg-surface-3 text-ink-2',
      )}
    >
      {children}
    </span>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-sm text-ink-3">
      <Loader2 size={16} className="animate-spin" />
      {label ?? 'Carregando…'}
    </div>
  );
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      {icon && <div className="mb-3 text-ink-3">{icon}</div>}
      <div className="text-sm font-medium">{title}</div>
      {children && <div className="mt-1 max-w-md text-sm text-ink-2">{children}</div>}
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  return (
    <div className="rounded-lg border border-critical/30 bg-critical/10 px-4 py-3 text-sm text-critical">
      {(error as Error)?.message ?? 'Algo deu errado'}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-[10px] border border-line bg-surface-2 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={clsx(
            'rounded-lg px-3 py-1.5 text-xs font-medium transition',
            o.value === value ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Modal({ title, open, onClose, children, footer, wide }: { title: string; open: boolean; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean | 'xl' }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[2000] flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-[8vh] backdrop-blur-sm" onMouseDown={onClose}>
      <div className={clsx('card w-full', wide === 'xl' ? 'max-w-5xl' : wide ? 'max-w-2xl' : 'max-w-lg')} onMouseDown={(e) => e.stopPropagation()}>
        <header className="flex items-center justify-between border-b border-line px-5 py-4">
          <h3 className="font-semibold">{title}</h3>
          <button className="btn btn-ghost p-1.5" onClick={onClose} aria-label="Fechar">
            <X size={16} />
          </button>
        </header>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex justify-end gap-2 border-t border-line px-5 py-3.5">{footer}</footer>}
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="mb-4 block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-3">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={clsx('relative h-5 w-9 rounded-full transition disabled:opacity-50', checked ? 'bg-accent' : 'bg-surface-3')}
    >
      <span className={clsx('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', checked ? 'left-[18px]' : 'left-0.5')} />
    </button>
  );
}

// ------------------------------------------------------------------ toasts
interface Toast {
  id: number;
  text: string;
  tone: 'good' | 'error' | 'info';
}
const ToastCtx = createContext<(text: string, tone?: Toast['tone']) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Toast['tone'] = 'good') => {
    const id = Date.now() + Math.random();
    setItems((l) => [...l, { id, text, tone }]);
    setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), Math.min(12000, 4500 + text.length * 30));
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-5 right-5 z-[3000] flex w-80 flex-col gap-2">
        {items.map((t) => (
          <div key={t.id} className="card pointer-events-auto flex items-start gap-2 px-4 py-3 text-sm">
            <span className={clsx('mt-0.5', t.tone === 'good' && 'text-good', t.tone === 'error' && 'text-critical', t.tone === 'info' && 'text-accent')}>
              {t.tone === 'error' ? <CircleAlert size={16} /> : t.tone === 'info' ? <Info size={16} /> : <CircleCheck size={16} />}
            </span>
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

import clsx from 'clsx';
import {
  Activity,
  Bell,
  Camera,
  Building2,
  Briefcase,
  Inbox,
  Palette,
  BellRing,
  Database,
  Cpu,
  FileBarChart,
  Gauge,
  History,
  House,
  KeyRound,
  LayoutDashboard,
  Lightbulb,
  LogOut,
  Mail,
  Map as MapIcon,
  Menu,
  Moon,
  Plug,
  Search,
  Siren,
  Sun,
  Users,
  Waves,
  X,
} from 'lucide-react';
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { actingTenant, DEMO } from '../lib/api';
import { useBrand } from '../lib/branding';
import { useAuth } from '../lib/auth';
import { kindLabel, roleLabel } from '../lib/format';
import { useAlerts, useDevices } from '../lib/queries';
import { showLocalAlert } from '../lib/push';
import { useRealtime } from '../lib/realtime';
import { useTheme } from '../lib/theme';
import type { Role } from '../lib/types';
import { MobileInvite } from './MobileAlerts';
import { useToast } from './ui';

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  role?: Role;
  badge?: number;
}

export function Logo() {
  const brand = useBrand();
  // Logo em endereço externo pode falhar (ex.: sem internet): mostra a inicial.
  const [broken, setBroken] = useState<string | null>(null);
  const showLogo = !!brand.logoUrl && broken !== brand.logoUrl;
  return (
    // Com logo, o nome vai embaixo: ao lado de um logo largo ele ficava cortado.
    <div className={showLogo ? 'space-y-2' : 'flex items-center gap-2.5'}>
      {showLogo ? (
        // Fundo branco no tema escuro: a maioria dos logos é feita para papel branco.
        <img src={brand.logoUrl!} onError={() => setBroken(brand.logoUrl)} alt="" className="h-10 max-w-[190px] object-contain object-left dark:rounded-[8px] dark:bg-white dark:px-2 dark:py-1" />
      ) : (
        <div className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-accent text-lg font-semibold text-[var(--accent-ink)] shadow-[0_4px_14px_-4px_var(--accent)]">
          {brand.isPlatform ? 'σ' : brand.productName.trim().charAt(0).toUpperCase()}
        </div>
      )}
      <div className="min-w-0 leading-tight">
        <div className="truncate text-[15px] font-semibold tracking-tight">{brand.productName}</div>
        <div className="text-[10.5px] text-ink-3">Monitoramento em tempo real</div>
      </div>
    </div>
  );
}

/** Assinatura discreta da plataforma, só se a empresa cliente escolheu mostrar. */
export function PoweredBy({ className }: { className?: string }) {
  const brand = useBrand();
  if (brand.isPlatform || !brand.showPoweredBy) return null;
  return <div className={clsx('text-[10.5px] text-ink-3', className)}>powered by <span className="font-semibold">SigmaPi</span></div>;
}

/** Toque num aviso com o painel já aberto: vai para a tela certa sem recarregar. */
export function useNotificationLinks() {
  const navigate = useNavigate();
  useEffect(() => {
    const h = (e: MessageEvent) => {
      if (e.data?.type === 'open-url' && typeof e.data.path === 'string') navigate(e.data.path);
    };
    navigator.serviceWorker?.addEventListener('message', h);
    return () => navigator.serviceWorker?.removeEventListener('message', h);
  }, [navigate]);
}

export function Layout() {
  const { user, logout, can } = useAuth();
  const [theme, toggleTheme] = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const loc = useLocation();
  const scoped = !!user?.condominiumId;
  const { data: open } = useAlerts('open', undefined, !scoped);
  const openCount = open?.total ?? 0;
  const rt = useRealtime();
  const toast = useToast();
  const navigate = useNavigate();
  const brand = useBrand();

  useEffect(() => setMobileOpen(false), [loc.pathname]);

  // Alerta novo: aviso na tela e notificação do navegador (se permitido).
  useEffect(
    () =>
      rt.onAlert((a) => {
        if (a.status !== 'open') return;
        toast(a.message, a.severity === 'critical' ? 'error' : 'info');
        if (document.hidden) void showLocalAlert(`${brand.productName} · novo alerta`, a.message, `alert-${a.id}`).catch(() => {});
      }),
    [rt, toast, brand.productName],
  );

  useNotificationLinks();

  const groups: { title: string; items: NavItem[] }[] = scoped
    ? [
        {
          title: user?.condominiumIds?.length === 1 ? 'Condomínio' : 'Condomínios',
          items: [
            { to: '/', label: user?.condominiumIds?.length === 1 ? 'Meu condomínio' : 'Meus condomínios', icon: <Building2 size={17} /> },
            { to: '/leituras', label: 'Leituras em campo', icon: <Camera size={17} /> },
          ],
        },
      ]
    : [
    {
      title: 'Gestão',
      items: [
        { to: '/condominios', label: 'Condomínios', icon: <Building2 size={17} /> },
        { to: '/leituras', label: 'Leituras em campo', icon: <Camera size={17} /> },
      ],
    },
    {
      title: 'Monitoramento',
      items: [
        { to: '/', label: 'Visão geral', icon: <LayoutDashboard size={17} /> },
        { to: '/ao-vivo', label: 'Ao vivo', icon: <Activity size={17} /> },
        { to: '/mapa', label: 'Mapa', icon: <MapIcon size={17} /> },
        { to: '/medidores', label: 'Medidores', icon: <Gauge size={17} /> },
        { to: '/reservatorios', label: 'Reservatórios', icon: <Waves size={17} /> },
        { to: '/dispositivos', label: 'Dispositivos', icon: <Cpu size={17} /> },
      ],
    },
    {
      title: 'Operação',
      items: [
        { to: '/alertas', label: 'Alertas', icon: <Siren size={17} />, badge: openCount },
        { to: '/analises', label: 'Análises', icon: <Lightbulb size={17} /> },
        { to: '/relatorios', label: 'Relatórios', icon: <FileBarChart size={17} /> },
      ],
    },
    {
      title: 'Configuração',
      items: [
        { to: '/regras', label: 'Regras de alerta', icon: <Bell size={17} /> },
        { to: '/integracoes', label: 'Integrações', icon: <Plug size={17} />, role: 'admin' },
        { to: '/api-e-webhooks', label: 'API e webhooks', icon: <KeyRound size={17} />, role: 'admin' },
        { to: '/usuarios', label: 'Usuários', icon: <Users size={17} />, role: 'admin' },
        { to: '/alteracoes', label: 'Histórico de alterações', icon: <History size={17} />, role: 'admin' },
        { to: '/empresa', label: 'Empresa e marca', icon: <Palette size={17} />, role: 'admin' },
        { to: '/email', label: 'E-mail de envio', icon: <Mail size={17} />, role: 'admin' },
      ],
    },
    ...(user?.isPlatformAdmin && !user.actingAsTenant
      ? [
          {
            title: 'Plataforma',
            items: [
              { to: '/plataforma/empresas', label: 'Empresas clientes', icon: <Briefcase size={17} /> },
              { to: '/plataforma/orcamentos', label: 'Pedidos de orçamento', icon: <Inbox size={17} /> },
              { to: '/plataforma/armazenamento', label: 'Armazenamento', icon: <Database size={17} /> },
            ],
          },
        ]
      : []),
  ];

  // Síndico ou alguém da equipe que também mora em uma unidade.
  if (user?.resident) groups.push({ title: 'Morador', items: [{ to: '/morador', label: 'Minha unidade', icon: <House size={17} /> }] });

  const sidebar = (
    <nav className="flex h-full flex-col">
      <div className="px-5 pb-5 pt-5">
        <Logo />
      </div>
      <div className="scroll-thin flex-1 overflow-y-auto px-3">
        {groups.map((g) => (
          <div key={g.title} className="mb-5">
            <div className="mb-1.5 px-2.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-3">{g.title}</div>
            {g.items
              .filter((i) => !i.role || can(i.role))
              .map((i) => (
                <NavLink
                  key={i.to}
                  to={i.to}
                  end={i.to === '/'}
                  className={({ isActive }) =>
                    clsx(
                      'mb-0.5 flex items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-[13.5px] transition',
                      isActive ? 'bg-accent-soft font-medium text-accent' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
                    )
                  }
                >
                  {i.icon}
                  <span className="flex-1">{i.label}</span>
                  {!!i.badge && <span className="rounded-full bg-critical px-1.5 text-[11px] font-semibold leading-[18px] text-white">{i.badge}</span>}
                </NavLink>
              ))}
          </div>
        ))}
      </div>
      <div className="border-t border-line p-3">
        <div className="flex items-center gap-2.5 rounded-[10px] px-2 py-2">
          <div className="grid h-8 w-8 place-items-center rounded-full bg-surface-3 text-sm font-semibold">{user?.name?.[0]?.toUpperCase()}</div>
          <NavLink to="/conta" className="min-w-0 flex-1 leading-tight hover:opacity-80" title="Minha conta">
            <div className="truncate text-sm font-medium">{user?.name}</div>
            <div className="text-[11px] text-ink-3">{user ? roleLabel[user.role] : ''}</div>
          </NavLink>
          <button className="btn btn-ghost p-1.5" title="Sair" onClick={logout}>
            <LogOut size={16} />
          </button>
        </div>
        <PoweredBy className="px-2 pt-1" />
      </div>
    </nav>
  );

  return (
    <div className="flex h-full print:block print:h-auto">
      <aside className="hidden w-[248px] shrink-0 border-r border-line bg-surface lg:block print:hidden">{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-[1500] lg:hidden" onClick={() => setMobileOpen(false)}>
          <div className="absolute inset-0 bg-black/50" />
          <aside className="absolute inset-y-0 left-0 w-[260px] bg-surface" onClick={(e) => e.stopPropagation()}>
            {sidebar}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col print:block">
        {DEMO && (
          <div className="bg-accent px-4 py-1.5 text-center text-xs font-medium text-white print:hidden">
            Modo demonstração: dados simulados, nenhuma alteração é salva.
          </div>
        )}
        {user?.actingAsTenant && (
          <div className="flex items-center justify-center gap-3 bg-warning px-4 py-1.5 text-center text-xs font-medium text-black print:hidden">
            Você está dentro da empresa {user.tenant?.name} como suporte da plataforma.
            <button
              className="rounded border border-black/30 px-2 py-0.5 font-semibold hover:bg-black/10"
              onClick={() => {
                actingTenant.set(null);
                window.location.assign('/plataforma/empresas');
              }}
            >
              Voltar para a plataforma
            </button>
          </div>
        )}
        <header className="sticky top-0 z-[1000] flex h-14 items-center gap-3 border-b border-line bg-page/85 px-4 backdrop-blur lg:px-8 print:hidden">
          <button className="btn btn-ghost p-1.5 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Menu">
            {mobileOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
          {scoped ? <div className="flex-1" /> : <GlobalSearch />}
          <div className="ml-auto flex items-center gap-1.5">
            <LiveBadge />
            {!scoped && (
              <button className="btn btn-ghost relative p-2" title="Alertas abertos" onClick={() => navigate('/alertas')}>
                {openCount ? <BellRing size={17} className="text-critical" /> : <Bell size={17} />}
                {!!openCount && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-critical" />}
              </button>
            )}
            <button className="btn btn-ghost p-2" title={theme === 'dark' ? 'Tema claro' : 'Tema escuro'} onClick={toggleTheme}>
              {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </button>
          </div>
        </header>
        <main className="scroll-thin flex-1 overflow-y-auto px-4 py-6 lg:px-8 lg:py-8 print:overflow-visible print:p-0">
          <div className="mx-auto max-w-[1480px]">
            <MobileInvite />
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}

function LiveBadge() {
  const { state, rate } = useRealtime();
  const tone = state === 'live' ? 'text-good' : state === 'connecting' ? 'text-warning' : 'text-critical';
  return (
    <div className="mr-1 hidden items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs sm:flex" title="Conexão em tempo real">
      <span className={clsx(tone)}>
        <span className="live-dot block" />
      </span>
      <span className="font-medium">{state === 'live' ? 'Ao vivo' : state === 'connecting' ? 'Conectando' : 'Reconectando'}</span>
      {state === 'live' && <span className="tabular text-ink-3">{rate} leituras/min</span>}
    </div>
  );
}

function GlobalSearch() {
  const { data: devices } = useDevices();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return (devices ?? []).filter((d) => d.name.toLowerCase().includes(s) || d.externalId.toLowerCase().includes(s) || d.location?.site?.toLowerCase().includes(s)).slice(0, 8);
  }, [q, devices]);

  return (
    <div className="relative w-full max-w-md">
      <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
      <input
        ref={ref}
        className="input h-9 pl-9 pr-14"
        placeholder="Buscar dispositivo, local ou ID…"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && results[0]) {
            navigate(`/dispositivos/${results[0].id}`);
            setQ('');
          }
        }}
      />
      <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-line px-1.5 text-[10px] text-ink-3 sm:block">Ctrl K</kbd>
      {open && results.length > 0 && (
        <div className="card absolute inset-x-0 top-11 z-50 overflow-hidden py-1">
          {results.map((d) => (
            <button
              key={d.id}
              className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface-2"
              onMouseDown={() => {
                navigate(`/dispositivos/${d.id}`);
                setQ('');
              }}
            >
              <span className="truncate">{d.name}</span>
              <span className="shrink-0 text-xs text-ink-3">{kindLabel[d.kind]}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

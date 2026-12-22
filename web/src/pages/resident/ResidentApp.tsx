import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowLeft, Camera, ChartColumn, House, LogOut, Moon, ReceiptText, Sun, UserRound } from 'lucide-react';
import { ReactNode, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router';
import { Logo, PoweredBy, useNotificationLinks } from '../../components/Layout';
import { MobileInvite } from '../../components/MobileAlerts';
import { Empty, ErrorBox, Spinner } from '../../components/ui';
import { api, DEMO } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { BrandScope } from '../../lib/branding';
import { lastDay, type Stay } from '../../lib/resident';
import { useTheme } from '../../lib/theme';
import { AccountPage } from '../Account';
import { BillsTab } from './BillsTab';
import { HomeTab } from './HomeTab';
import { ReadingsTab } from './ReadingsTab';
import { UsageTab } from './UsageTab';

const TABS = [
  { to: '/morador', label: 'Início', icon: House },
  { to: '/morador/consumo', label: 'Consumo', icon: ChartColumn },
  { to: '/morador/contas', label: 'Contas', icon: ReceiptText },
  { to: '/morador/leituras', label: 'Leituras', icon: Camera },
  { to: '/morador/conta', label: 'Conta', icon: UserRound },
];

const LAST = 'sigmapi.stay';

/** Área do morador, pensada para o celular e com a marca do condomínio da unidade. */
export function ResidentApp() {
  const { user } = useAuth();
  useNotificationLinks();
  const [picked, setPicked] = useState(() => localStorage.getItem(LAST));
  const { data: stays, error } = useQuery({ queryKey: ['morador'], queryFn: () => api.get<Stay[]>('/morador') });
  if (error) return <Shell><ErrorBox error={error} /></Shell>;
  if (!stays) return <Spinner />;
  const stay = stays.find((s) => s.id === picked) ?? stays[0];
  const pick = (id: string) => {
    localStorage.setItem(LAST, id);
    setPicked(id);
  };
  return (
    <BrandScope brand={stay?.brand ?? null}>
      <Shell stays={stays} stay={stay} onPick={pick}>
        <Routes>
          <Route path="morador/conta" element={<AccountPage />} />
          {stay && (
            // key: trocar de unidade não pode deixar na tela nada da anterior.
            <Route key={stay.id} path="morador">
              <Route index element={<HomeTab key={stay.id} stay={stay} />} />
              <Route path="consumo" element={<UsageTab key={stay.id} stay={stay} />} />
              <Route path="contas" element={<BillsTab key={stay.id} stay={stay} />} />
              <Route path="leituras" element={<ReadingsTab key={stay.id} stay={stay} />} />
            </Route>
          )}
          {!stay && (
            <Route
              path="morador"
              element={
                <Empty icon={<House size={28} />} title="Nenhuma unidade no seu acesso">
                  Peça à administração do condomínio um convite para a sua unidade.
                </Empty>
              }
            />
          )}
          <Route path="*" element={<Navigate to="/morador" replace />} />
        </Routes>
        {user?.accessScope !== 'unit' && (
          <Link to="/" className="btn mt-6 w-full justify-center">
            <ArrowLeft size={15} /> Voltar ao painel
          </Link>
        )}
      </Shell>
    </BrandScope>
  );
}

function Shell({ stays = [], stay, onPick, children }: { stays?: Stay[]; stay?: Stay; onPick?: (id: string) => void; children: ReactNode }) {
  const { logout } = useAuth();
  const [theme, toggleTheme] = useTheme();
  const { pathname } = useLocation();
  const contact = stay && [stay.brand.supportPhone, stay.brand.supportEmail].filter(Boolean).join(' · ');
  return (
    <div className="flex h-full flex-col">
      {DEMO && <div className="bg-accent px-4 py-1.5 text-center text-xs font-medium text-[var(--accent-ink)]">Modo demonstração: dados simulados.</div>}
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-2xl items-center gap-1 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <Logo />
          </div>
          <button className="btn btn-ghost p-2.5" aria-label={theme === 'dark' ? 'Tema claro' : 'Tema escuro'} onClick={toggleTheme}>
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button className="btn btn-ghost p-2.5" aria-label="Sair" onClick={logout}>
            <LogOut size={18} />
          </button>
        </div>
      </header>
      <main className="scroll-thin flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-4 pb-8 pt-4">
          {stay && pathname !== '/morador/conta' && (
            <div className="mb-4">
              {stays.length > 1 ? (
                <label className="block">
                  <span className="label">Unidade</span>
                  <select className="input h-11 text-base" value={stay.id} onChange={(e) => onPick?.(e.target.value)}>
                    {stays.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.unitLabel} · {s.condominiumName}
                        {s.current ? '' : ` (até ${lastDay(s.endsAt!)})`}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <>
                  <h1 className="text-xl font-semibold tracking-tight">Unidade {stay.unitLabel}</h1>
                  <p className="text-sm text-ink-2">{stay.condominiumName}</p>
                </>
              )}
              {!stay.current && <p className="mt-3 rounded-[10px] bg-surface-3 px-3.5 py-2.5 text-sm text-ink-2">Você morou nesta unidade até {lastDay(stay.endsAt!)}. Aqui fica só o que é do seu período.</p>}
            </div>
          )}
          <MobileInvite account="/morador/conta" />
          {children}
          {contact && <p className="mt-6 text-center text-xs text-ink-3">Dúvidas? {contact}</p>}
          <PoweredBy className="mt-3 text-center" />
        </div>
      </main>
      <nav className="border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto grid max-w-2xl grid-cols-5">
          {TABS.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end className={({ isActive }) => clsx('flex min-h-15 flex-col items-center justify-center gap-0.5 text-[11px]', isActive ? 'font-semibold text-ink' : 'text-ink-2')}>
              {({ isActive }) => (
                <>
                  {/* A cor da marca vai no fundo: como cor de texto ela pode sumir no tema claro ou no escuro. */}
                  <span className={clsx('rounded-full px-3.5 py-1', isActive && 'bg-accent text-[var(--accent-ink)]')}>
                    <Icon size={19} />
                  </span>
                  {label}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}

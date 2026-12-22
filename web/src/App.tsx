import { ReactNode } from 'react';
import { BrowserRouter, HashRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router';
import { Layout } from './components/Layout';
import { Spinner, ToastProvider } from './components/ui';
import { DEMO } from './lib/api';
import { AuthProvider, useAuth } from './lib/auth';
import { BrandingProvider } from './lib/branding';
import { CompanyPage } from './pages/Company';
import { MailPage } from './pages/MailPage';
import { TenantsPage } from './pages/Tenants';
import { LeadsPage } from './pages/Leads';
import { StoragePage } from './pages/Storage';
import { RealtimeProvider } from './lib/realtime';
import type { Role } from './lib/types';
import { AccountPage } from './pages/Account';
import { AlertsPage } from './pages/Alerts';
import { CondoDetailPage } from './pages/CondoDetail';
import { CondominiumsPage } from './pages/Condominiums';
import { UnitDetailPage } from './pages/UnitDetail';
import { ApiPage } from './pages/ApiPage';
import { FieldReaderApp } from './pages/FieldReader';
import { FieldReadingsPage } from './pages/FieldReadings';
import { SelfReadingPage } from './pages/SelfReading';
import { InvitePage } from './pages/Invite';
import { ResidentApp } from './pages/resident/ResidentApp';
import { DashboardPage } from './pages/Dashboard';
import { DeviceDetailPage } from './pages/DeviceDetail';
import { DevicesPage } from './pages/Devices';
import { AuditPage } from './pages/Audit';
import { ForgotPasswordPage, ResetPasswordPage } from './pages/ResetPassword';
import { AnalysesPage } from './pages/Analyses';
import { IntegrationsPage } from './pages/Integrations';
import { LivePage } from './pages/Live';
import { LoginPage } from './pages/Login';
import { MapPage } from './pages/MapPage';
import { MetersPage } from './pages/Meters';
import { ReportsPage } from './pages/Reports';
import { ReservoirsPage } from './pages/Reservoirs';
import { RulesPage } from './pages/Rules';
import { UsersPage } from './pages/Users';

// No modo demonstração (página estática) as rotas usam #, que funciona em qualquer hospedagem.
const Router = DEMO ? HashRouter : BrowserRouter;

export function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrandingProvider>
          <Router>
            <Shell />
          </Router>
        </BrandingProvider>
      </AuthProvider>
    </ToastProvider>
  );
}

function Shell() {
  const { user, loading } = useAuth();
  const { pathname } = useLocation();
  // Página do morador: só com o link da unidade, com ou sem alguém logado no aparelho.
  if (pathname.startsWith('/autoleitura/')) {
    return (
      <Routes>
        <Route path="autoleitura/:token" element={<SelfReadingPage />} />
      </Routes>
    );
  }
  if (loading) return <Spinner label="Carregando…" />;
  // O link do e-mail vale mesmo com outra pessoa conectada neste navegador.
  if (pathname === '/redefinir-senha') return <ResetPasswordPage />;
  if (pathname === '/convite') return <InvitePage />;
  if (!user) return pathname === '/esqueci-senha' ? <ForgotPasswordPage /> : <LoginPage />;
  // Morador só tem a área dele; quem também é da equipe entra por "Minha unidade".
  if (user.accessScope === 'unit' || (user.resident && /^\/morador(\/|$)/.test(pathname))) return <ResidentApp />;
  if (user.role === 'reader') {
    // Leiturista: só a tela de leitura no celular.
    return (
      <Routes>
        <Route path="leitura/*" element={<FieldReaderApp />} />
        <Route path="conta" element={<div className="mx-auto max-w-xl p-4"><Link to="/leitura" className="btn mb-4">Voltar</Link><AccountPage /></div>} />
        <Route path="*" element={<Navigate to="/leitura" replace />} />
      </Routes>
    );
  }
  if (user.condominiumId) {
    // Acesso restrito: síndico entra direto no condomínio; administradora vê a lista dos seus.
    const single = user.condominiumIds?.length === 1 ? user.condominiumIds[0] : null;
    return (
      <RealtimeProvider enabled>
        <Routes>
          {user.role !== 'viewer' && <Route path="leitura/*" element={<FieldReaderApp />} />}
          <Route element={<Layout />}>
            <Route path="leituras" element={<FieldReadingsPage />} />
            <Route index element={single ? <CondoDetailPage restrictedId={single} /> : <CondominiumsPage />} />
            {!single && <Route path="condominios/:id" element={<CondoDetailPage />} />}
            <Route path="unidades/:id" element={<UnitDetailPage />} />
            <Route path="conta" element={<AccountPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </RealtimeProvider>
    );
  }
  return (
    <RealtimeProvider enabled>
      <Routes>
        {user.role !== 'viewer' && <Route path="leitura/*" element={<FieldReaderApp />} />}
        <Route element={<Layout />}>
          <Route index element={<DashboardPage />} />
          <Route path="leituras" element={<FieldReadingsPage />} />
          <Route path="condominios" element={<CondominiumsPage />} />
          <Route path="condominios/:id" element={<CondoDetailPage />} />
          <Route path="unidades/:id" element={<UnitDetailPage />} />
          <Route path="ao-vivo" element={<LivePage />} />
          <Route path="mapa" element={<MapPage />} />
          <Route path="medidores" element={<MetersPage />} />
          <Route path="reservatorios" element={<ReservoirsPage />} />
          <Route path="dispositivos" element={<DevicesPage />} />
          <Route path="dispositivos/:id" element={<DeviceDetailPage />} />
          <Route path="alertas" element={<AlertsPage />} />
          <Route path="analises" element={<AnalysesPage />} />
          <Route path="insights" element={<Navigate to="/analises" replace />} />
          <Route path="relatorios" element={<ReportsPage />} />
          <Route path="regras" element={<RulesPage />} />
          <Route path="integracoes" element={<Guard role="admin"><IntegrationsPage /></Guard>} />
          <Route path="api-e-webhooks" element={<Guard role="admin"><ApiPage /></Guard>} />
          <Route path="usuarios" element={<Guard role="admin"><UsersPage /></Guard>} />
          <Route path="alteracoes" element={<Guard role="admin"><AuditPage /></Guard>} />
          <Route path="empresa" element={<Guard role="admin"><CompanyPage /></Guard>} />
          <Route path="email" element={<Guard role="admin"><MailPage /></Guard>} />
          {user.isPlatformAdmin && !user.actingAsTenant && <Route path="plataforma/empresas" element={<TenantsPage />} />}
          {user.isPlatformAdmin && !user.actingAsTenant && <Route path="plataforma/orcamentos" element={<LeadsPage />} />}
          {user.isPlatformAdmin && !user.actingAsTenant && <Route path="plataforma/armazenamento" element={<StoragePage />} />}
          <Route path="conta" element={<AccountPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </RealtimeProvider>
  );
}

function Guard({ role, children }: { role: Role; children: ReactNode }) {
  const { can } = useAuth();
  return can(role) ? <>{children}</> : <Navigate to="/" replace />;
}

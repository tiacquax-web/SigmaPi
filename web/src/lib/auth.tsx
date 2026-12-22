import { useQueryClient } from '@tanstack/react-query';
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { actingTenant, api, DEMO, session, setUnauthorizedHandler } from './api';
import { disablePush, syncPush } from './push';
import type { Role, SessionUser } from './types';

interface AuthCtx {
  user: SessionUser | null;
  loading: boolean;
  needsSetup: boolean;
  login: (email: string, password: string) => Promise<void>;
  setup: (name: string, email: string, password: string) => Promise<void>;
  logout: () => void;
  /** Recarrega o usuário (e a marca da empresa). */
  refresh: () => Promise<void>;
  can: (role: Role) => boolean;
}

const Ctx = createContext<AuthCtx | null>(null);
const RANK: Record<Role, number> = { viewer: 1, operator: 2, admin: 3 };

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);

  const clear = useCallback(() => {
    session.set(null);
    actingTenant.set(null);
    setUser(null);
    qc.clear();
  }, [qc]);

  // Sair de propósito desliga os avisos deste aparelho; sessão vencida não (eles continuam chegando).
  const logout = useCallback(() => {
    const limit = new Promise((r) => setTimeout(r, 3000));
    void Promise.race([disablePush().catch(() => {}), limit]).then(clear);
  }, [clear]);

  const userId = user?.id;
  useEffect(() => {
    if (userId) syncPush(userId).catch(() => {});
  }, [userId]);

  useEffect(() => {
    setUnauthorizedHandler(clear);
    (async () => {
      try {
        if (DEMO && !session.token) session.set('demo');
        if (session.token) setUser(await api.get<SessionUser>('/auth/me'));
        else setNeedsSetup((await api.get<{ needsSetup: boolean }>('/auth/status')).needsSetup);
      } catch {
        session.set(null);
      } finally {
        setLoading(false);
      }
    })();
  }, [clear]);

  const accept = async (r: { token: string; user: SessionUser }) => {
    session.set(r.token);
    actingTenant.set(null);
    // /auth/me traz também a marca da empresa.
    setUser(await api.get<SessionUser>('/auth/me').catch(() => r.user));
    setNeedsSetup(false);
  };

  const value: AuthCtx = {
    user,
    loading,
    needsSetup,
    login: async (email, password) => accept(await api.post('/auth/login', { email, password })),
    setup: async (name, email, password) => accept(await api.post('/auth/setup', { name, email, password })),
    logout,
    refresh: async () => setUser(await api.get<SessionUser>('/auth/me')),
    can: (role) => !!user && RANK[user.role] >= RANK[role],
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('AuthProvider ausente');
  return v;
}

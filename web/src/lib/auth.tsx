import { useQueryClient } from '@tanstack/react-query';
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { actingTenant, api, ApiError, DEMO, session, setUnauthorizedHandler } from './api';
import { disablePush, syncPush } from './push';
import type { Role, SessionUser } from './types';

interface AuthCtx {
  user: SessionUser | null;
  loading: boolean;
  needsSetup: boolean;
  login: (email: string, password: string) => Promise<void>;
  setup: (name: string, email: string, password: string) => Promise<void>;
  /** Entra com uma sessão já criada pelo servidor (convite do morador). */
  enter: (r: { token: string; user: SessionUser }) => Promise<void>;
  logout: () => void;
  /** Recarrega o usuário (e a marca da empresa). */
  refresh: () => Promise<void>;
  can: (role: Role) => boolean;
}

const Ctx = createContext<AuthCtx | null>(null);
const RANK: Record<Role, number> = { reader: 0, viewer: 1, operator: 2, admin: 3 };

/** Último usuário, para abrir o painel sem internet (o servidor confere a sessão na volta do sinal). */
const USER_KEY = 'sigmapi.user';
const savedUser = {
  get(): SessionUser | null {
    try {
      return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null');
    } catch {
      return null;
    }
  },
  set(u: SessionUser | null) {
    try {
      if (u) localStorage.setItem(USER_KEY, JSON.stringify(u));
      else localStorage.removeItem(USER_KEY);
    } catch {
      /* armazenamento cheio ou indisponível */
    }
  },
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);

  const clear = useCallback(() => {
    session.set(null);
    actingTenant.set(null);
    savedUser.set(null);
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
      } catch (e) {
        // Sem internet ou servidor reiniciando: continua com o último usuário.
        const saved = e instanceof ApiError && e.status < 500 ? null : savedUser.get();
        if (saved) setUser(saved);
        else session.set(null);
      } finally {
        setLoading(false);
      }
    })();
  }, [clear]);

  useEffect(() => {
    if (user && !DEMO) savedUser.set(user);
  }, [user]);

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
    enter: async (r) => {
      // Outra pessoa podia estar conectada neste navegador. O convite aberto na tela já foi usado: não consultar de novo.
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'invite' });
      await accept(r);
    },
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

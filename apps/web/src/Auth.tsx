import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Navigate, Outlet } from "react-router-dom";
import {
  api,
  ApiError,
  getToken,
  isCurrentSession,
  onUnauthorized,
  post,
  sessionGeneration,
  setToken,
} from "./api";
import type { Me, User } from "./api";
import { startDraftSession } from "./drafts";
import { Loading } from "./ui";

type AuthState = {
  /** Signed-in account with host grants and `canLaunch` once `/auth/me` has resolved. */
  user: Me | null;
  /** True while the initial session restore is still running. */
  loading: boolean;
  /** True once `/auth/me` has loaded for the current session; write controls wait for this. */
  meLoaded: boolean;
  /** Session generation counter for callers that need to discard cross-account responses. */
  sessionGen: number;
  login: (user: User, token: string) => void;
  logout: () => void;
  refreshMe: () => Promise<Me | null>;
};

// Keep a single context identity across lazy pages and development refreshes.
const AuthContext = createContext<AuthState | null>(null);
export function useAuth() {
  const state = useContext(AuthContext);
  if (!state) throw new Error("登录状态未接入，请刷新页面。");
  return state;
}

export function loginDestination(_user?: User | null) {
  return "/workspace";
}

function normalizeMe(raw: User & Partial<Me>): Me {
  return {
    id: raw.id,
    email: raw.email,
    displayName: raw.displayName,
    role: raw.role,
    grants: Array.isArray(raw.grants) ? raw.grants : [],
    canLaunch: Array.isArray(raw.canLaunch) ? raw.canLaunch : [],
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [meLoaded, setMeLoaded] = useState(false);
  const [sessionGen, setSessionGen] = useState(() => sessionGeneration());
  const retryTimer = useRef<number | undefined>(undefined);
  const lastFocusRefresh = useRef(0);

  const clearRetry = () => {
    if (retryTimer.current !== undefined) {
      window.clearTimeout(retryTimer.current);
      retryTimer.current = undefined;
    }
  };

  const fetchMe = useCallback(async (attempt = 0): Promise<Me | null> => {
    const token = getToken();
    const gen = sessionGeneration();
    if (!token) {
      setUser(null);
      setMeLoaded(false);
      setLoading(false);
      return null;
    }
    try {
      const me = normalizeMe(await api<Me>("/auth/me"));
      if (!isCurrentSession(gen)) return null;
      clearRetry();
      setUser(me);
      setMeLoaded(true);
      setLoading(false);
      return me;
    } catch (e) {
      if (!isCurrentSession(gen)) return null;
      if (e instanceof ApiError && e.status === 401) {
        clearRetry();
        startDraftSession();
        setToken(null);
        setSessionGen(sessionGeneration());
        setUser(null);
        setMeLoaded(false);
        setLoading(false);
        return null;
      }
      // Retry transiently failed `/auth/me` with exponential backoff (including 429).
      const delay = Math.min(15000, 1000 * 2 ** Math.min(attempt, 4));
      clearRetry();
      retryTimer.current = window.setTimeout(() => {
        if (isCurrentSession(gen)) void fetchMe(attempt + 1);
      }, delay);
      return null;
    }
  }, []);

  const refreshMe = useCallback(() => fetchMe(0), [fetchMe]);

  useEffect(() => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    void fetchMe(0);
    return clearRetry;
  }, [fetchMe]);

  useEffect(() => {
    return onUnauthorized(() => {
      clearRetry();
      startDraftSession();
      setToken(null);
      setSessionGen(sessionGeneration());
      setUser(null);
      setMeLoaded(false);
      setLoading(false);
    });
  }, []);

  // Moderately refresh grants and launch rights when returning to the tab.
  useEffect(() => {
    if (!user) return;
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefresh.current < 15_000) return;
      lastFocusRefresh.current = now;
      void refreshMe();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [user, refreshMe]);

  // Unsent dialog contents and cached module/table state belong to one account.
  const login = useCallback(
    (u: User, token: string) => {
      clearRetry();
      startDraftSession();
      setToken(token);
      setSessionGen(sessionGeneration());
      // Keep grants/canLaunch empty until `/auth/me` responds: never infer GM write rights early.
      setUser(normalizeMe({ ...u, grants: [], canLaunch: [] }));
      setMeLoaded(false);
      setLoading(false);
      void fetchMe(0);
    },
    [fetchMe],
  );

  const logout = useCallback(() => {
    clearRetry();
    post("/auth/logout").catch(() => {});
    startDraftSession();
    setToken(null);
    setSessionGen(sessionGeneration());
    setUser(null);
    setMeLoaded(false);
    setLoading(false);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, meLoaded, sessionGen, login, logout, refreshMe }}>
      {children}
    </AuthContext.Provider>
  );
}

export function AuthGuard({ role }: { role?: "player" | "gm" }) {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to={role === "gm" ? "/login/gm" : "/login"} replace />;
  if (role && user.role !== role) return <Navigate to={loginDestination(user)} replace />;
  return <Outlet />;
}

import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Navigate, Outlet } from "react-router-dom";
import { api, ApiError, getToken, post, setToken } from "./api";
import type { User } from "./api";
import { clearAllDrafts } from "./drafts";
import { Loading } from "./ui";

type AuthState = {
  user: User | null;
  loading: boolean;
  login: (user: User, token: string) => void;
  logout: () => void;
};

// Keep a single context identity across lazy pages and development refreshes.
const AuthContext = createContext<AuthState | null>(null);
export function useAuth() {
  const state = useContext(AuthContext);
  if (!state) throw new Error("登录状态未接入，请刷新页面。");
  return state;
}

export function loginDestination(user: User) {
  return user.role === "gm" ? "/gm" : "/app";
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    let live = true,
      timer = 0;
    // Only a 401 means the session is gone. Rate limits (429), server errors and network failures keep the session and retry.
    const check = (attempt: number) =>
      api<User>("/auth/me")
        .then((u) => {
          if (live) {
            setUser(u);
            setLoading(false);
          }
        })
        .catch((e) => {
          if (!live) return;
          if (e instanceof ApiError && e.status === 401) {
            setToken(null);
            setLoading(false);
            return;
          }
          timer = window.setTimeout(
            () => void check(attempt + 1),
            Math.min(15000, 1000 * 2 ** attempt),
          );
        });
    void check(0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);
  // Unsent dialog contents belong to one account.
  const userId = user?.id;
  useEffect(() => {
    if (userId) return clearAllDrafts;
  }, [userId]);
  const login = (u: User, token: string) => {
    setToken(token);
    setUser(u);
  };
  const logout = () => {
    post("/auth/logout").catch(() => {});
    setToken(null);
    setUser(null);
  };
  return (
    <AuthContext.Provider value={{ user, loading, login, logout }}>{children}</AuthContext.Provider>
  );
}

export function AuthGuard({ role }: { role?: "player" | "gm" }) {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to={role === "gm" ? "/login/gm" : "/login"} replace />;
  if (role && user.role !== role) return <Navigate to={loginDestination(user)} replace />;
  return <Outlet />;
}

import { createContext, useContext } from "react";
import type { User } from "./api";

type AuthState = {
  user: User | null;
  loading: boolean;
  login: (user: User, token: string) => void;
  logout: () => void;
};

// Keep a single context identity across lazy pages and development refreshes.
export const AuthContext = createContext<AuthState | null>(null);
export function useAuth() {
  const state = useContext(AuthContext);
  if (!state) throw new Error("登录状态未接入，请刷新页面。");
  return state;
}

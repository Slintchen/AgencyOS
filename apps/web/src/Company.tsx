import { createContext, useContext, type ReactNode } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { NotificationToasts } from "./Notifications";
import { useAuth } from "./Auth";
import { selectedCompany } from "./api";
import { useResource } from "./useResource";
import { Loading } from "./ui";
export type Company = { id: string; name: string; manager: boolean; version: number };
export type Site = {
  headline: string;
  intro: string;
  description: string;
  about: string;
  cover: string | null;
  accent: string;
};
export type CompanySite = Company & { invite: string | null; site: Site | null };
const CompanyContext = createContext<Company | null>(null);
export const useCompany = () => useContext(CompanyContext);
// Only TA pages receive this local presentation role. Account and admin views use useAuth unchanged.
export function useEmployee() {
  const auth = useAuth();
  const c = useCompany();
  const u = auth.user;
  if (!c || c.id === "hq" || !u) return auth;
  const role: "gm" | "player" = c.manager ? "gm" : "player";
  return { ...auth, user: { ...u, role, grants: [], canLaunch: c.manager ? ["ta"] : [] } };
}
export function CompanyGate({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const { data, error } = useResource<Company[]>("/ta/branches");
  const selected = selectedCompany();
  const company = data?.find((c) => c.id === selected);
  if (error)
    return (
      <div className="loading">
        {error}
        <Link to="/ta/branches">返回公司列表</Link>
      </div>
    );
  if (!data) return <Loading />;
  if (!company) return <Navigate to="/ta/branches" replace />;
  if (!pathname.startsWith("/field/") && company.manager !== pathname.startsWith("/gm"))
    return <Navigate replace to={company.manager ? "/gm" : "/app"} />;
  return (
    <CompanyContext.Provider value={company}>
      <NotificationToasts key={`${user?.id}:${company.id}`} company={company} />
      {children}
    </CompanyContext.Provider>
  );
}

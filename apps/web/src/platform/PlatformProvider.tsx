import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { isCurrentSession, sessionGeneration } from "../api";
import { useAuth } from "../Auth";
import { fetchModules, fetchProtocol } from "./api";
import type { ModuleList, ProtocolInfo, RulesModule } from "./types";

type PlatformState = {
  protocol: ProtocolInfo | null;
  moduleList: ModuleList | null;
  modules: RulesModule[];
  loading: boolean;
  error: string;
  hasCapability: (capability: string) => boolean;
  moduleById: (id: string | null | undefined) => RulesModule | undefined;
  refreshModules: () => Promise<void>;
};

const PlatformContext = createContext<PlatformState | null>(null);

export function usePlatform() {
  const ctx = useContext(PlatformContext);
  if (!ctx) throw new Error("平台模块上下文未初始化。");
  return ctx;
}

export function PlatformProvider({ children }: { children: ReactNode }) {
  const { user, sessionGen } = useAuth();
  const [protocol, setProtocol] = useState<ProtocolInfo | null>(null);
  const [moduleList, setModuleList] = useState<ModuleList | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const gen = sessionGeneration();
    setLoading(true);
    setError("");
    try {
      const proto = await fetchProtocol();
      if (!isCurrentSession(gen)) return;
      setProtocol(proto);
      if (!user) {
        setModuleList(null);
        return;
      }
      const list = await fetchModules();
      if (!isCurrentSession(gen)) return;
      setModuleList(list);
    } catch (e) {
      if (!isCurrentSession(gen)) return;
      setError((e as Error).message);
    } finally {
      if (isCurrentSession(gen)) setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    // Clear previous account's module list immediately on account switch or logout.
    setModuleList(null);
    setError("");
    if (!user) {
      setLoading(false);
      return;
    }
    void load();
  }, [user, sessionGen, load]);

  const modules = useMemo(() => moduleList?.modules ?? [], [moduleList]);

  const capabilitySet = useMemo(() => new Set(protocol?.capabilities ?? []), [protocol]);

  const hasCapability = useCallback(
    (capability: string) => capabilitySet.has(capability),
    [capabilitySet],
  );

  const moduleById = useCallback(
    (id: string | null | undefined) => (id ? modules.find((m) => m.id === id) : undefined),
    [modules],
  );

  const value = useMemo<PlatformState>(
    () => ({
      protocol,
      moduleList,
      modules,
      loading,
      error,
      hasCapability,
      moduleById,
      refreshModules: load,
    }),
    [protocol, moduleList, modules, loading, error, hasCapability, moduleById, load],
  );

  return <PlatformContext.Provider value={value}>{children}</PlatformContext.Provider>;
}

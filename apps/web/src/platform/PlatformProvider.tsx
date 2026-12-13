import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
  const userId = user?.id ?? null;
  const [protocol, setProtocol] = useState<ProtocolInfo | null>(null);
  const [moduleList, setModuleList] = useState<ModuleList | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const sequence = useRef(0);
  const load = useCallback(async () => {
    const request = ++sequence.current;
    const gen = sessionGeneration();
    setLoading(true);
    setError("");
    try {
      const proto = await fetchProtocol();
      if (request !== sequence.current || !isCurrentSession(gen)) return;
      setProtocol(proto);
      if (!userId) {
        setModuleList(null);
        return;
      }
      const list = await fetchModules();
      if (request !== sequence.current || !isCurrentSession(gen)) return;
      setModuleList(list);
    } catch (e) {
      if (request !== sequence.current || !isCurrentSession(gen)) return;
      setError((e as Error).message);
    } finally {
      if (request === sequence.current && isCurrentSession(gen)) setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    // Only clear and reload when the signed-in account or session changes; same-session
    // `/auth/me` refreshes (e.g. tab focus) keep the existing module list mounted.
    setModuleList(null);
    setError("");
    if (!userId) {
      setLoading(false);
      return;
    }
    void load();
  }, [userId, sessionGen, load]);

  // An administrator can install modules or change launch policy while this tab is away.
  useEffect(() => {
    if (!userId) return;
    let last = 0;
    const refetch = () => {
      if (Date.now() - last < 15000) return;
      last = Date.now();
      void load();
    };
    window.addEventListener("focus", refetch);
    return () => window.removeEventListener("focus", refetch);
  }, [userId, load]);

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

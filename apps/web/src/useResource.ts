import { useCallback, useEffect, useRef, useState } from "react";
import { api, isCurrentSession, onSessionChange, sessionGeneration } from "./api";

export function useResource<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!!path);
  const request = useRef(0);
  const currentPath = useRef(path);
  currentPath.current = path;

  const reload = useCallback(async () => {
    const generation = ++request.current;
    const authGen = sessionGeneration();
    if (!path) {
      setData(null);
      setError("");
      setLoading(false);
      return;
    }
    setError("");
    try {
      const result = await api<T>(path);
      if (
        generation === request.current &&
        currentPath.current === path &&
        isCurrentSession(authGen)
      ) {
        setData(result);
      }
    } catch (e) {
      if (
        generation === request.current &&
        currentPath.current === path &&
        isCurrentSession(authGen)
      ) {
        setError((e as Error).message);
      }
    } finally {
      if (
        generation === request.current &&
        currentPath.current === path &&
        isCurrentSession(authGen)
      ) {
        setLoading(false);
      }
    }
  }, [path]);

  useEffect(() => {
    setData(null);
    setError("");
    setLoading(!!path);
    void reload();
    const unsub = onSessionChange(() => {
      request.current++;
      setData(null);
      setError("");
      setLoading(!!path);
      void reload();
    });
    return () => {
      request.current++;
      unsub();
    };
  }, [path, reload]);

  return { data, setData, error, loading, reload };
}

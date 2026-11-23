import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

export function useResource<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const currentPath = useRef(path);
  currentPath.current = path;
  const reload = useCallback(async () => {
    const generation = ++request.current;
    setError("");
    try {
      const result = await api<T>(path);
      if (generation === request.current && currentPath.current === path) setData(result);
    } catch (e) {
      if (generation === request.current && currentPath.current === path)
        setError((e as Error).message);
    } finally {
      if (generation === request.current && currentPath.current === path) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    setData(null);
    setLoading(true);
    void reload();
    return () => {
      request.current++;
    };
  }, [reload]);
  return { data, setData, error, loading, reload };
}

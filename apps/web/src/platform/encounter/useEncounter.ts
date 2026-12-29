import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { api, ApiError, isCurrentSession, onSessionChange, sessionGeneration } from "../../api";
import { commandBody, type Send, type Snapshot } from "./model";

// Signal a change, never share a privileged response between the board and console.
const changes = new Set<(path: string, session: number) => void>();

// A lost write response is ambiguous. Bound the wait even on older WebViews, then read;
// never automatically replay a roll, a ruling, or a reward settlement.
async function requestSnapshot(path: string, body?: ReturnType<typeof commandBody>) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12_000);
  try {
    return await api<Snapshot>(path, {
      signal: controller.signal,
      ...(body && { method: "POST", body: JSON.stringify(body) }),
    });
  } finally {
    window.clearTimeout(timeout);
  }
}

// One instance per table and access scope. A write invalidates any earlier in-flight poll.
export function useEncounter(path: string, boardVersion?: number) {
  const session = useSyncExternalStore(onSessionChange, sessionGeneration, sessionGeneration);
  const gate = useMemo(
    () => ({ path, session, sequence: 0, reading: false, writing: false, active: false }),
    [path, session],
  );
  const [result, setResult] = useState<{ gate: typeof gate; data: Snapshot }>();
  const snapshot = result?.gate === gate ? result.data : undefined;
  const [busy, setBusy] = useState(false);
  const [syncError, setSyncError] = useState("");
  const [actionError, setActionError] = useState("");

  const accept = useCallback(
    (data: Snapshot) => {
      setResult((prev) =>
        prev?.gate === gate && prev.data.version > data.version ? prev : { gate, data },
      );
      setSyncError("");
    },
    [gate],
  );

  const fail = useCallback((error: unknown, action: boolean) => {
    const message = error instanceof Error ? error.message : "同步失败，请重试。";
    if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
      setResult(undefined);
      setActionError("");
      setSyncError(message);
    } else if (action) {
      setActionError(
        error instanceof ApiError && (error.status === 409 || error.status === 0)
          ? `${message} 请核对最新记录后再操作。`
          : message,
      );
    } else setSyncError(message);
  }, []);

  const refresh = useCallback(async () => {
    const state = gate;
    if (!state.active || state.reading || state.writing || !isCurrentSession(session)) return;
    const request = ++state.sequence;
    state.reading = true;
    try {
      const data = await requestSnapshot(path);
      if (request === state.sequence && isCurrentSession(session)) accept(data);
    } catch (error) {
      if (request === state.sequence && isCurrentSession(session)) fail(error, false);
    } finally {
      if (request === state.sequence) state.reading = false;
    }
  }, [accept, fail, gate, path, session]);

  useEffect(() => {
    gate.active = true;
    setSyncError("");
    setActionError("");
    setBusy(false);
    const changed = (other: string, generation: number) => {
      if (other !== path || generation !== session || gate.writing) return;
      gate.reading = false;
      setActionError("");
      void refresh();
    };
    changes.add(changed);
    window.addEventListener("online", refresh);
    const timer = window.setInterval(refresh, 4000);
    return () => {
      changes.delete(changed);
      window.removeEventListener("online", refresh);
      window.clearInterval(timer);
      gate.active = false;
      gate.sequence++;
      gate.reading = false;
    };
  }, [gate, path, refresh, session]);

  useEffect(() => {
    gate.reading = false;
    void refresh();
  }, [boardVersion, gate, refresh]);

  const send: Send = async (command) => {
    const state = gate;
    if (!snapshot || syncError || !state.active || state.writing || !isCurrentSession(session))
      return false;
    const request = ++state.sequence;
    state.reading = false;
    state.writing = true;
    setBusy(true);
    setActionError("");
    try {
      const data = await requestSnapshot(path, commandBody(snapshot, command));
      for (const notify of changes) notify(path, session);
      if (request !== state.sequence || !isCurrentSession(session)) return false;
      accept(data);
      return true;
    } catch (error) {
      if (request !== state.sequence || !isCurrentSession(session)) return false;
      fail(error, true);
      state.writing = false;
      await refresh();
      return false;
    } finally {
      state.writing = false;
      if (state.active && isCurrentSession(session)) setBusy(false);
    }
  };
  return { snapshot, busy, send, syncError, actionError, refresh };
}

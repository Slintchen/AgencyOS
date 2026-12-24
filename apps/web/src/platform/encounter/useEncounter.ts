import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, isCurrentSession, post, sessionGeneration } from "../../api";
import { commandBody, type Send, type Snapshot } from "./model";

// One instance per table and access scope. A write invalidates any earlier in-flight poll.
export function useEncounter(path: string) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [syncError, setSyncError] = useState("");
  const [actionError, setActionError] = useState("");
  const [session] = useState(sessionGeneration);
  const gate = useRef({ sequence: 0, reading: false, writing: false });

  const accept = useCallback((data: Snapshot) => {
    setSnapshot((prev) => (prev && prev.version > data.version ? prev : data));
    setSyncError("");
  }, []);

  const fail = useCallback((error: unknown, action: boolean) => {
    const message = error instanceof Error ? error.message : "同步失败，请重试。";
    if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
      setSnapshot(undefined);
      setActionError("");
      setSyncError(message);
    } else if (action) {
      setActionError(
        error instanceof ApiError && error.status === 409
          ? `${message} 请核对最新记录后再操作。`
          : message,
      );
    } else setSyncError(message);
  }, []);

  const refresh = useCallback(async () => {
    const state = gate.current;
    if (state.reading || state.writing || !isCurrentSession(session)) return;
    const request = ++state.sequence;
    state.reading = true;
    try {
      const data = await api<Snapshot>(path, { signal: AbortSignal.timeout(12000) });
      if (request === state.sequence && isCurrentSession(session)) accept(data);
    } catch (error) {
      if (request === state.sequence && isCurrentSession(session)) fail(error, false);
    } finally {
      if (request === state.sequence) state.reading = false;
    }
  }, [accept, fail, path, session]);

  useEffect(() => {
    const state = gate.current;
    void refresh();
    const timer = window.setInterval(refresh, 4000);
    return () => {
      window.clearInterval(timer);
      state.sequence++;
      state.reading = false;
    };
  }, [refresh]);

  const send: Send = async (command) => {
    const state = gate.current;
    if (!snapshot || state.writing || !isCurrentSession(session)) return false;
    const request = ++state.sequence;
    state.reading = false;
    state.writing = true;
    setBusy(true);
    setActionError("");
    try {
      const data = await post<Snapshot>(path, commandBody(snapshot, command));
      if (request !== state.sequence || !isCurrentSession(session)) return false;
      accept(data);
      return true;
    } catch (error) {
      if (request !== state.sequence || !isCurrentSession(session)) return false;
      fail(error, true);
      state.writing = false;
      void refresh();
      return false;
    } finally {
      state.writing = false;
      setBusy(false);
    }
  };
  return { snapshot, busy, send, syncError, actionError, refresh };
}

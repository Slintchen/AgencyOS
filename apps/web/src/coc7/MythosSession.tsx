import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, isCurrentSession, sessionGeneration } from "../api";
import { mythosRequest, retryMythos, type MythosSheet } from "./mythos";
import { CocError } from "./shared";

type Request = ReturnType<typeof mythosRequest>;

/** The parent is keyed by session, role and table/card. Keep uncertain writes in memory
 * across modal close, but never in draft storage (a request may contain a KP secret). */
export function useMythosSession(
  base: string,
  library: boolean,
  changed: (version: number) => void,
) {
  const [cards, setCards] = useState<MythosSheet[]>();
  const [pending, setPending] = useState<Request>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [saved, setSaved] = useState(0);
  const serial = useRef(0),
    live = useRef(false),
    sending = useRef(false);
  const [session] = useState(sessionGeneration);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!isCurrentSession(session) || sending.current) return;
    const seq = ++serial.current;
    const current = () => live.current && seq === serial.current && isCurrentSession(session);
    try {
      const next = library
        ? [await api<MythosSheet>(base, { cache: "no-store" })]
        : (await api<{ cards: MythosSheet[] }>(base, { cache: "no-store" })).cards;
      if (!current()) return;
      setCards(next);
      setLoadError("");
    } catch (e) {
      if (!current()) return;
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
        setCards(undefined);
        setPending(undefined);
        setNotice("");
      }
      setLoadError((e as Error).message);
    }
  }, [base, library, session]);

  async function send(request: Request) {
    if (!isCurrentSession(session) || sending.current || (pending && pending !== request)) return;
    const current = () => live.current && isCurrentSession(session);
    sending.current = true;
    serial.current++;
    setBusy(true);
    setError("");
    setNotice("");
    const secret = request.path === base + "/secrets";
    let version: number | undefined;
    try {
      const init = { method: "POST", body: request.body };
      if (secret) await api(request.path, init);
      else if (library) version = (await api<MythosSheet>(request.path, init)).version;
      else version = (await api<{ card: MythosSheet }>(request.path, init)).card.version;
    } catch (e) {
      if (!current()) return;
      const status = e instanceof ApiError ? e.status : 0;
      setPending(retryMythos(status) ? request : undefined);
      setError((e as Error).message + (status === 409 ? " 请核对最新记录后再操作。" : ""));
      if ([401, 403, 404].includes(status)) setCards(undefined);
      sending.current = false;
      setBusy(false);
      void refresh();
      return;
    }
    if (!current()) return;
    setPending(undefined);
    setNotice(secret ? "本桌机密已保存。" : "已记录，正在核对最新资料。");
    setSaved((v) => v + 1);
    sending.current = false;
    // A replay receipt may be older than the current sheet. Never substitute it for a fresh GET.
    if (!secret) {
      await refresh();
      if (!current()) return;
      setNotice("已记录。");
    }
    setBusy(false);
    if (version !== undefined) changed(version);
  }

  return {
    base,
    cards,
    busy,
    pending,
    error,
    loadError,
    notice,
    saved,
    refresh,
    send,
    locked: busy || !!pending || !!loadError,
    submit: (path: string, fields: Record<string, unknown>) => {
      if (!busy && !pending && !loadError) void send(mythosRequest(base + path, fields));
    },
    discard() {
      if (!window.confirm("已核对最新记录？清除待确认项不会撤销服务端操作。")) return;
      setPending(undefined);
      setError("");
      void refresh();
    },
  };
}

export type MythosSession = ReturnType<typeof useMythosSession>;

export function MythosFeedback({ state }: { state: MythosSession }) {
  const { pending, error, loadError, notice, busy, refresh, send, discard } = state;
  return (
    <>
      <div className="mythos-actions">
        <button type="button" disabled={busy} onClick={() => void refresh()}>
          刷新记录
        </button>
        <span role="status">{notice || (busy ? "正在提交…" : "")}</span>
      </div>
      <CocError error={loadError} />
      <CocError error={error} />
      {!state.cards && !loadError && <p>正在读取秘传与典籍…</p>}
      {pending && (
        <div className="abyss-operation-pending">
          <p>操作结果尚未确认。请勿重复结算，重试将沿用原编号和原内容。</p>
          <div className="mythos-actions">
            <button type="button" disabled={busy} onClick={() => void send(pending)}>
              按原请求重试
            </button>
            <button type="button" disabled={busy} onClick={discard}>
              已核对，清除待确认项
            </button>
          </div>
        </div>
      )}
    </>
  );
}

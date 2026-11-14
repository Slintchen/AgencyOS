import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import { ApiError, api } from "../api";
import { CocError } from "./shared";

type MusicAccount = {
  configured: boolean;
  loggedIn: boolean;
  hasStored?: boolean;
  account?: { nickname: string; vipType: number };
  checkedAt?: string;
  reason?: string;
};

function accountError(error: unknown) {
  if (error instanceof ApiError && error.status === 401)
    return "平台登录已失效，请重新登录平台后再连接网易云。";
  if (error instanceof ApiError && error.status === 403)
    return "只有守密人可以管理自己的音乐账号。";
  return (error as Error).message;
}

/** Mounted only for the scenario's Keeper. No account data enters shared music state. */
export function MusicAccountPanel({
  sourceRevision,
  onChanged,
}: {
  sourceRevision?: string;
  onChanged: () => void;
}) {
  const [status, setStatus] = useState<MusicAccount | null>(null),
    [editing, setEditing] = useState(false),
    [cookie, setCookie] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const requestEpoch = useRef(0),
    mutation = useRef<AbortController | null>(null);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const epoch = ++requestEpoch.current;
    try {
      const value = await api<MusicAccount>("/coc7/music/account", { signal });
      if (!signal?.aborted && epoch === requestEpoch.current) {
        setStatus(value);
        setError("");
      }
    } catch (e) {
      if (!signal?.aborted && epoch === requestEpoch.current)
        setError(accountError(e));
    }
  }, []);

  useEffect(() => {
    const aborter = new AbortController();
    void refresh(aborter.signal);
    return () => aborter.abort();
  }, [refresh, sourceRevision]);
  useEffect(() => () => mutation.current?.abort(), []);

  function closeEditor() {
    setCookie("");
    setEditing(false);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!cookie.trim() || busy) return;
    const value = cookie.trim();
    ++requestEpoch.current;
    const aborter = new AbortController();
    mutation.current = aborter;
    const timeout = setTimeout(() => aborter.abort(), 20000);
    // Clear the credential before waiting on the network. It is never persisted
    // or retained in a retry queue; failed validation requires a fresh entry.
    setCookie("");
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = await api<MusicAccount>("/coc7/music/account", {
        method: "PUT",
        body: JSON.stringify({ cookie: value }),
        signal: aborter.signal,
      });
      ++requestEpoch.current;
      setStatus(next);
      closeEditor();
      setNotice("音乐账号已连接，将按该账号的曲目权限获取音源。");
      onChanged();
    } catch (e) {
      setError(accountError(e));
    } finally {
      setCookie("");
      setBusy(false);
      clearTimeout(timeout);
      mutation.current = null;
    }
  }

  async function disconnect() {
    if (busy) return;
    ++requestEpoch.current;
    const aborter = new AbortController();
    mutation.current = aborter;
    const timeout = setTimeout(() => aborter.abort(), 20000);
    setBusy(true);
    setError("");
    setNotice("");
    closeEditor();
    try {
      const next = await api<MusicAccount>("/coc7/music/account", {
        method: "DELETE",
        signal: aborter.signal,
      });
      ++requestEpoch.current;
      setStatus(next);
      setNotice("已移除本平台保存的音乐登录，不影响网易云其他设备。");
      onChanged();
    } catch (e) {
      setError(accountError(e));
    } finally {
      setBusy(false);
      clearTimeout(timeout);
      mutation.current = null;
    }
  }

  return (
    <section className="abyss-music-account" aria-label="守密人网易云账号">
      <header>
        <span>
          <ShieldCheck size={14} />
          网易云账号
        </span>
        <small>仅守密人可见</small>
      </header>
      {status ? (
        <>
          <p className="abyss-music-account-status">
            {status.loggedIn && status.account ? (
              <>
                <strong>{status.account.nickname}</strong>
                <span>
                  {status.account.vipType > 0 ? "会员账号" : "普通账号"}
                </span>
              </>
            ) : (
              <span>尚未连接账号 · 使用匿名音源</span>
            )}
          </p>
          {status.configured && status.reason && (
            <p className="abyss-muted">{status.reason}</p>
          )}
          {!status.configured && (
            <p className="abyss-muted">
              账号连接暂不可用，请联系平台管理员完成音乐服务配置。
            </p>
          )}
          <div className="abyss-music-account-actions">
            <button
              type="button"
              disabled={busy || !status.configured}
              onClick={() => {
                setCookie("");
                setEditing(true);
                setError("");
                setNotice("");
              }}
            >
              <KeyRound size={14} />
              {status.loggedIn ? "更新 Cookie" : "Cookie 登录"}
            </button>
            {(status.loggedIn || status.hasStored) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void disconnect()}
              >
                {status.loggedIn ? "退出音乐账号" : "移除已保存登录"}
              </button>
            )}
            <button
              type="button"
              aria-label="刷新网易云登录状态"
              disabled={busy}
              onClick={() => {
                void refresh();
                onChanged();
              }}
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="abyss-muted">
            {error ? "暂时无法读取音乐登录状态。" : "正在读取音乐登录状态…"}
          </p>
          {error && (
            <button type="button" onClick={() => void refresh()}>
              重试读取状态
            </button>
          )}
        </>
      )}
      {editing && (
        <form
          className="abyss-music-cookie-form"
          onSubmit={submit}
          autoComplete="off"
        >
          <p>
            仅发送到平台配置的网易云音乐服务。请使用您有权使用的账号；Cookie
            不会发送给玩家。
          </p>
          <label>
            网易云 Cookie
            <input
              type="password"
              aria-label="网易云 Cookie"
              autoComplete="off"
              spellCheck={false}
              maxLength={16000}
              required
              disabled={busy}
              value={cookie}
              onChange={(e) => setCookie(e.target.value)}
              placeholder="粘贴您自己的登录 Cookie"
            />
          </label>
          <p className="abyss-muted">
            会员曲目仍以网易云返回的账号权限为准，不能播放的曲目不会被解锁。
          </p>
          <div className="abyss-music-account-actions">
            <button type="submit" disabled={busy || !cookie.trim()}>
              {busy ? "正在验证…" : "验证并登录"}
            </button>
            <button type="button" disabled={busy} onClick={closeEditor}>
              取消
            </button>
          </div>
        </form>
      )}
      <CocError error={error} />
      {notice && (
        <p className="abyss-success" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}

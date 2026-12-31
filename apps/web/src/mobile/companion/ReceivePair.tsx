import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { MonitorSmartphone } from "lucide-react";
import { useAuth } from "../../Auth";
import { usePlatformTheme } from "../../platform/theme";
import { parsePair } from "./pair";
import PairImage from "./PairImage";
import { requestCompanion } from "./requests";
import { labels } from "./types";
import "./receivePair.css";

declare global {
  interface Window {
    __agencyPairLink?: string;
  }
}

const openEvent = "agency:open-receive";

export function ReceivePair() {
  return (
    <button
      className="companion-receive-open"
      type="button"
      aria-haspopup="dialog"
      onClick={() => window.dispatchEvent(new Event(openEvent))}
    >
      <MonitorSmartphone size={17} aria-hidden />
      连接副屏
    </button>
  );
}

type Incoming = { code: string; serial: number; session?: number; waiting?: boolean };

export function PairListener() {
  const { loading, user, sessionGen } = useAuth();
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const serial = useRef(0);
  const close = useCallback(() => setIncoming(null), []);
  const session = user ? sessionGen : undefined;
  useEffect(() => {
    function open(code: string) {
      setIncoming({ code, serial: ++serial.current, session });
    }
    const paste = () => open("");
    function receive() {
      const value = window.__agencyPairLink;
      delete window.__agencyPairLink;
      if (typeof value === "string" && value) open(value);
    }
    window.addEventListener(openEvent, paste);
    window.addEventListener("agency:pair-link", receive);
    receive(); // Android can deliver the launch intent before React mounts.
    return () => {
      window.removeEventListener(openEvent, paste);
      window.removeEventListener("agency:pair-link", receive);
    };
  }, [session]);

  if (!incoming || loading) return null;
  // Bind a cold-start or pre-login link to the first account that can confirm it.
  if (incoming.session !== session) {
    setIncoming(incoming.session === undefined ? { ...incoming, session, waiting: false } : null);
    return null;
  }
  if (incoming.waiting) return null;
  return (
    <PairDialog
      key={incoming.serial}
      initial={incoming.code}
      close={close}
      waitForLogin={() => setIncoming({ ...incoming, waiting: true })}
    />
  );
}

function PairDialog({
  initial,
  close,
  waitForLogin,
}: {
  initial: string;
  close: () => void;
  waitForLogin: () => void;
}) {
  const { user, meLoaded } = useAuth();
  const { theme } = usePlatformTheme();
  const navigate = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const [code, setCode] = useState(initial);
  const [expired, setExpired] = useState(false);
  const preview = !expired && code ? parsePair(code) : null;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    function back(event: Event) {
      if (event.defaultPrevented || !el.open) return;
      event.preventDefault();
      close();
    }
    window.addEventListener("agency:companion-back", back, true);
    return () => {
      window.removeEventListener("agency:companion-back", back, true);
      el.close();
    };
  }, [close]);

  function fill(value: string) {
    setCode(value);
    setExpired(false);
  }

  return (
    <dialog
      className="companion-receive"
      data-mode={theme}
      ref={dialog}
      aria-labelledby="companion-receive-title"
      onCancel={close}
    >
      <h2 id="companion-receive-title" tabIndex={-1}>
        连接副屏
      </h2>
      {!user ? (
        <>
          <p>请先登录与电脑端相同的账号，再确认连接。若临时码已过期，请重新扫码或粘贴。</p>
          <div className="companion-receive-actions">
            <button type="button" onClick={close}>
              取消
            </button>
            <button type="button" onClick={waitForLogin}>
              先去登录
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!meLoaded || !preview) return;
            const pair = parsePair(code);
            if (!pair) return setExpired(true);
            close();
            requestCompanion(pair.path, pair.mode);
            navigate(pair.path);
          }}
        >
          <label htmlFor="companion-receive-code">电脑端临时码 · 5 分钟内有效</label>
          <textarea
            id="companion-receive-code"
            placeholder="在这里粘贴临时码"
            rows={3}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={code}
            onChange={(event) => fill(event.target.value)}
          />
          <PairImage onCode={fill} />
          {preview ? (
            <p role="status">
              <strong>
                {labels[preview.mode]}副屏 · {user.displayName}
              </strong>
              <bdi>{preview.path}</bdi>
              {meLoaded ? "确认后将打开团桌，请先保存当前编辑。" : "正在同步账号权限…"}
            </p>
          ) : code ? (
            <p role="alert">
              临时码无效或已过期。请核对服务器、三角机构分公司和两端时间后重新生成。
            </p>
          ) : (
            <p>请使用与电脑端相同的账号。连接不会改变团桌权限。</p>
          )}
          <div className="companion-receive-actions">
            <button type="button" onClick={close}>
              取消
            </button>
            <button type="submit" disabled={!preview || !meLoaded}>
              确认连接
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

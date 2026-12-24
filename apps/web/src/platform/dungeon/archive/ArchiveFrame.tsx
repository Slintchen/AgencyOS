import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isCurrentSession } from "../../../api";
import { useAuth } from "../../../Auth";
import { createOperationId } from "../../api";
import { usePlatformTheme } from "../../theme";
import { archiveChannel, type Monster } from "./bridge";

type Props = { moduleId: string; edition: string; onPick?: (monster: Monster) => void };

export function ArchiveFrame(props: Props) {
  const { sessionGen } = useAuth();
  const [attempt, setAttempt] = useState(0);
  return (
    <Reader
      {...props}
      key={`${sessionGen}:${props.moduleId}:${props.edition}:${!!props.onPick}:${attempt}`}
      session={sessionGen}
      retry={() => setAttempt((previous) => previous + 1)}
    />
  );
}

function Reader({
  moduleId,
  edition,
  session,
  retry,
  onPick,
}: Props & { session: number; retry: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const pick = useRef(onPick);
  const { theme } = usePlatformTheme();
  const [request] = useState(createOperationId);
  const [initialTheme] = useState(theme);
  const [state, setState] = useState<"waiting" | "ready" | "timeout" | "invalid">("waiting");
  const picking = !!onPick;
  const query = new URLSearchParams({
    archive: picking ? "monster" : "1",
    edition,
    request,
    theme: initialTheme,
  });
  useLayoutEffect(() => {
    pick.current = onPick;
  }, [onPick]);
  useLayoutEffect(() => {
    const owner = frame.current?.ownerDocument.defaultView;
    const source = frame.current?.contentWindow;
    if (!owner || !source) {
      setState("timeout");
      return;
    }
    // The tactical map can live in a popup. Only that window receives its frame's messages.
    // A same-origin, script-created popup may have an about:blank location with origin "null".
    const read = archiveChannel(location.origin, source, moduleId, edition, request, picking);
    const timer = owner.setTimeout(() => setState("timeout"), 20000);
    const receive = (event: MessageEvent) => {
      if (!isCurrentSession(session)) return;
      const reply = read(event);
      if (reply?.type === "ready") {
        owner.clearTimeout(timer);
        setState("ready");
      } else if (reply?.type === "invalid") setState("invalid");
      else if (reply?.type === "pick") pick.current?.(reply.monster);
    };
    owner.addEventListener("message", receive);
    return () => {
      owner.clearTimeout(timer);
      owner.removeEventListener("message", receive);
    };
  }, [moduleId, edition, session, request, picking]);
  const ready = state === "ready" || state === "invalid";
  useEffect(() => {
    if (ready)
      frame.current?.contentWindow?.postMessage(
        { type: "agencyos:theme-v1", theme },
        location.origin,
      );
  }, [ready, theme]);
  const label = picking ? "怪物图鉴" : "档案馆";
  return (
    <div
      className="dg-archive-reader"
      style={{ display: "flex", flex: 1, minWidth: 0, minHeight: 0, flexDirection: "column" }}
    >
      {state === "waiting" && <p role="status">正在打开{label}…</p>}
      {state === "invalid" && <p role="alert">这份资料不完整或数值超出范围，请选择其他怪物。</p>}
      {state === "timeout" && (
        <p role="alert">
          {label}未能就绪，请检查模块网页包。{" "}
          <button type="button" className="p-btn small" onClick={retry}>
            重试
          </button>
        </p>
      )}
      <iframe
        ref={frame}
        title={`${label} · ${edition} 版`}
        src={`/api/module-web/${encodeURIComponent(moduleId)}/#${query}`}
        referrerPolicy="no-referrer"
        inert={!ready}
        style={{
          visibility: ready ? undefined : "hidden",
          display: "block",
          boxSizing: "border-box",
          flex: 1,
          minHeight: 0,
          width: "100%",
          border: "2px solid var(--p-line-strong)",
          background: "var(--p-surface)",
        }}
      />
    </div>
  );
}

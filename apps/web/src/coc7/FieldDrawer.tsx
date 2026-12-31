import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Expand,
  Minimize2,
  Music,
  PanelBottom,
  ExternalLink,
  Scale,
  Settings2,
  Swords,
  Users,
} from "lucide-react";

export type FieldPage = "story" | "crew" | "encounters" | "rulings" | "sound" | "session";

export function useFieldDrawer(
  scope: string,
  mobile: boolean,
  feed: RefObject<HTMLDivElement | null>,
) {
  const [page, select] = useState<FieldPage | null>(null);
  const [large, expand] = useState(false);
  const [last, remember] = useState<FieldPage | null>(null);
  const [host] = useState(() => document.createElement("div"));
  const [detached, setPopup] = useState<{ scope: string; child: Window } | null>(null);
  const popup = !mobile && detached?.scope === scope ? detached.child : null;
  const [blocked, setBlocked] = useState(false);
  const dock = useCallback(() => {
    setPopup(null);
    setBlocked(false);
  }, []);
  useLayoutEffect(() => {
    dock();
    remember(null);
    select(null);
    expand(false);
  }, [scope, mobile, dock]);

  // Resizing the journal should keep the latest line in view, but never pull a reader
  // who has scrolled up to inspect an earlier roll back to the bottom.
  useLayoutEffect(() => {
    const log = feed.current;
    if (mobile || !log || !scope) return;
    let height = log.clientHeight;
    const observer = new ResizeObserver(() => {
      if (!log.clientHeight) return;
      if (log.scrollHeight - log.scrollTop - height < 48) log.scrollTop = log.scrollHeight;
      height = log.clientHeight;
    });
    observer.observe(log);
    return () => observer.disconnect();
  }, [scope, mobile, feed]);

  const open = useCallback((next: FieldPage | null) => {
    if (next) remember(next);
    else expand(false);
    select(next);
  }, []);
  function detach(initial: FieldPage) {
    const child = window.open("", "_blank", "popup,width=1024,height=740,resizable=yes");
    if (!child || child === window || child.closed) {
      setBlocked(true);
      return;
    }
    setBlocked(false);
    open(initial);
    setPopup({ scope, child });
  }
  return { page, large, expand, open, last, popup, blocked, detach, dock, host };
}

type Props = {
  drawer: ReturnType<typeof useFieldDrawer>;
  story?: string;
  sound?: string;
  active: boolean;
  manage: boolean;
};

export function FieldTools({ drawer, story, sound, active, manage }: Props) {
  const { page, large, expand, open, last, popup, dock } = drawer;
  const handle = useRef<HTMLButtonElement>(null);
  const start = useRef<number | null>(null);
  const tabs = [
    ["story", story, BookOpen],
    ["crew", active ? "人物" : "结团名单", Users],
    ["encounters", "战斗与追逐", Swords],
    ["rulings", "规则与裁定", Scale],
    ["sound", sound, Music],
    ["session", manage ? "桌务" : undefined, Settings2],
  ] as const;
  const available = tabs.filter(([, label]) => label);
  const current = available.some(([id]) => id === page);
  const reopen = available.find(([id]) => id === last) ?? available[0];
  useLayoutEffect(() => {
    if (!page) return;
    if (!current) {
      dock();
      open(null);
      return;
    }
    if (popup) return;
    function escape(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.repeat) return;
      if (
        document.querySelector(
          '[aria-modal="true"],dialog[open],.cb-drawer.is-open,.tw-investigation.drawer',
        )
      )
        return;
      if (large) expand(false);
      else open(null);
      handle.current?.focus({ preventScroll: true });
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [page, current, large, expand, open, popup, dock]);

  const toggle = () => open(page ? null : reopen[0]);
  return (
    <nav className="field-tools" aria-label="桌内工具">
      {!popup && (
        <button
          type="button"
          ref={handle}
          className="field-grip"
          aria-label={page ? "收起桌内工具" : "展开桌内工具"}
          aria-expanded={!!page}
          title="点击收展，向上或向下拖动调整高度"
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            start.current = e.clientY;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerCancel={() => {
            start.current = null;
          }}
          onPointerUp={(e) => {
            if (!e.isPrimary || start.current === null) return;
            const distance = start.current - e.clientY;
            if (Math.abs(distance) < 24) return;
            start.current = null;
            if (distance > 0) {
              if (page || distance > 180) expand(true);
              open(page ?? reopen[0]);
            } else if (large && distance > -180) expand(false);
            else open(null);
          }}
          onClick={(e) => {
            if (!e.detail || start.current !== null) toggle();
            start.current = null;
          }}
        >
          {page ? <ChevronDown size={19} /> : <ChevronUp size={19} />}
          <span>{page ? "收起" : "工具"}</span>
        </button>
      )}
      <div className="field-shortcuts">
        {available.map(([id, label, Icon]) => (
          <button
            type="button"
            key={id}
            aria-expanded={page === id}
            aria-controls={`field-${id}`}
            onClick={() => open(!popup && page === id ? null : id)}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </div>
      {!popup && page && (
        <button
          type="button"
          className="field-size"
          aria-label={large ? "还原抽屉" : "放大抽屉"}
          title={large ? "还原抽屉" : "放大抽屉"}
          onClick={() => expand(!large)}
        >
          {large ? <Minimize2 size={17} /> : <Expand size={17} />}
          <span>{large ? "还原" : "放大"}</span>
        </button>
      )}
      {popup ? (
        <button className="field-return" type="button" onClick={dock}>
          <PanelBottom size={17} />
          收回到底栏
        </button>
      ) : (
        <button
          className="field-pop"
          type="button"
          aria-label="弹出工具窗口"
          title="弹出工具窗口"
          onClick={() => drawer.detach(page ?? reopen[0])}
        >
          <ExternalLink size={17} />
          <span>弹出窗口</span>
        </button>
      )}
    </nav>
  );
}

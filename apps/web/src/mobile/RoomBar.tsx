import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowDownToLine, ChevronLeft, Monitor, Smartphone } from "lucide-react";
import { useChatPosition } from "./ChatPosition";
import "./room.css";

export function FocusChat({ open }: { open: () => void }) {
  return (
    <button type="button" className="m2-open" onClick={open}>
      <Smartphone size={16} />
      手机聊天
    </button>
  );
}

/** Mount inside the existing chat, never in a second room or socket tree. */
export function RoomBar({
  title,
  detail,
  view,
  closeLabel = "切换到完整团桌",
  close,
  children,
}: {
  title: string;
  detail: string;
  view: string;
  closeLabel?: string;
  close: () => void;
  children?: ReactNode;
}) {
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = bar.current!.parentElement!;
    const viewportRoot = host.closest<HTMLElement>(".abyss-field") ?? host;
    const viewport = window.visualViewport;
    const sync = () => {
      if (!viewport || viewport.scale !== 1) return;
      viewportRoot.style.setProperty("--m2-height", `${viewport.height}px`);
      viewportRoot.style.setProperty("--m2-top", `${viewport.offsetTop}px`);
    };
    document.body.classList.add("m2-active");
    sync();
    viewport?.addEventListener("resize", sync);
    viewport?.addEventListener("scroll", sync);
    return () => {
      viewport?.removeEventListener("resize", sync);
      viewport?.removeEventListener("scroll", sync);
      document.body.classList.remove("m2-active");
      viewportRoot.style.removeProperty("--m2-height");
      viewportRoot.style.removeProperty("--m2-top");
    };
  }, []);
  const unread = useChatPosition(bar, view);
  function latest() {
    const feed = bar.current?.parentElement?.querySelector<HTMLElement>("[data-m2-feed]");
    if (feed) feed.scrollTop = feed.scrollHeight;
    else bar.current?.parentElement?.querySelector(".m2-rolls")?.scrollTo(0, 0);
  }
  return (
    <div className="m2-bar" ref={bar}>
      <Link to="/mobile" aria-label="返回手机首页">
        <ChevronLeft size={23} />
      </Link>
      <div className="m2-title">
        <strong>{title}</strong>
        <small>{detail}</small>
      </div>
      {children}
      <button
        type="button"
        className="chat30-latest"
        aria-label={unread ? `${unread} 条新消息，跳到最新消息` : "跳到最新消息"}
        onClick={latest}
      >
        <ArrowDownToLine size={19} />
        {unread > 0 && <span aria-live="polite">{unread > 99 ? "99+" : unread}</span>}
      </button>
      <button type="button" aria-label={closeLabel} onClick={close}>
        <Monitor size={19} />
      </button>
    </div>
  );
}

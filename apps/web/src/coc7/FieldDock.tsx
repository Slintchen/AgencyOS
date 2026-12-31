import { useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AppWindow, PanelBottom } from "lucide-react";
import type { useFieldDrawer } from "./FieldDrawer";

// Move a stable portal container, not a second React tree. In particular, switching
// windows must not dispose pending actions, re-read the chapter or lose typed input.
export function FieldDock({
  drawer,
  title,
  children,
}: {
  drawer: ReturnType<typeof useFieldDrawer>;
  title: string;
  children: ReactNode;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const { popup, dock, blocked, host } = drawer;
  useLayoutEffect(() => {
    const home = anchor.current!;
    host.className = "field-host";
    home.append(host);
    return () => host.remove();
  }, [host]);

  useLayoutEffect(() => {
    if (!popup) return;
    const home = anchor.current!;
    const app = home.closest<HTMLElement>(".abyss-app")!;
    const doc = popup.document;
    doc.documentElement.lang = document.documentElement.lang || "zh-CN";
    doc.body.style.margin = "0";
    doc.body.className = "abyss-app field-window field-expanded";
    function theme() {
      for (const attr of ["data-textures", "data-night"]) {
        const value = app.getAttribute(attr);
        if (value === null) doc.body.removeAttribute(attr);
        else doc.body.setAttribute(attr, value);
      }
    }
    theme();
    const observer = new MutationObserver(theme);
    observer.observe(app, { attributes: true, attributeFilter: ["data-textures", "data-night"] });
    const links: HTMLLinkElement[] = [];
    for (const node of document.head.querySelectorAll("style,link[rel=stylesheet]")) {
      const copy = node.cloneNode(true) as HTMLLinkElement | HTMLStyleElement;
      if (copy instanceof HTMLLinkElement) links.push(copy);
      doc.head.append(copy);
    }
    function move(to: HTMLElement) {
      const positions = Array.from(
        host.querySelectorAll(".field-page, .field-shortcuts"),
        (node) => ({ node, top: node.scrollTop, left: node.scrollLeft }),
      );
      to.append(host);
      const restore = () => {
        if (host.parentNode !== to) return;
        for (const { node, top, left } of positions) node.scrollTo(left, top);
      };
      restore();
      if (to === doc.body)
        for (const link of links) link.addEventListener("load", restore, { once: true });
    }
    move(doc.body);
    function back() {
      if (host.parentNode !== home) move(home);
      dock();
    }
    function leave() {
      back();
      popup?.close();
    }
    popup.addEventListener("pagehide", back);
    window.addEventListener("pagehide", leave);
    return () => {
      observer.disconnect();
      window.removeEventListener("pagehide", leave);
      popup.removeEventListener("pagehide", back);
      if (host.parentNode !== home && home.isConnected) move(home);
      popup.close();
    };
  }, [popup, dock, host]);
  useLayoutEffect(() => {
    if (popup) popup.document.title = `${title} · 桌内工具`;
  }, [popup, title]);
  return (
    <>
      <div className="field-anchor" ref={anchor} />
      {createPortal(children, host)}
      {blocked && (
        <div className="field-notice" role="alert">
          未能打开工具窗口，请允许本站弹窗后重试。
          <button type="button" onClick={dock}>
            知道了
          </button>
        </div>
      )}
      {popup && (
        <nav className="field-tools field-remote" aria-label="独立工具窗口">
          <button type="button" onClick={() => popup.focus()}>
            <AppWindow size={17} />
            查看工具窗口
          </button>
          <button type="button" onClick={dock}>
            <PanelBottom size={17} />
            收回到底栏
          </button>
        </nav>
      )}
    </>
  );
}

import { useLayoutEffect, useState, type RefObject } from "react";
import { unreadAfter } from "../platform/chat/mobile";

/** Track the existing, keyed transcript. No message bodies or extra subscriptions. */
export function useChatPosition(bar: RefObject<HTMLElement | null>, view: string) {
  const [count, setCount] = useState(0);
  useLayoutEffect(() => {
    setCount(0);
    const feed = bar.current?.parentElement?.querySelector<HTMLElement>("[data-m2-feed]");
    if (!feed) return;
    const transcript = () =>
      Array.from(
        feed.querySelectorAll<HTMLElement>(
          ":scope > :is(.p-msg, .abyss-message, .chat-message, .system-message)",
        ),
      );
    let rows = transcript();
    let seen = rows.at(-1);
    let marker: HTMLElement | undefined;
    let follow = true;
    let anchor: HTMLElement | undefined;
    let offset = 0;

    const mark = (n: number) => {
      const first = n ? rows[rows.length - n] : undefined;
      if (marker !== first) {
        marker?.removeAttribute("data-chat-unread");
        first?.setAttribute("data-chat-unread", "");
        marker = first;
      }
      setCount(n);
    };
    const remember = () => {
      // Find the first visible row without measuring the entire history on every scroll.
      const top = feed.getBoundingClientRect().top;
      let lo = 0,
        hi = rows.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (rows[mid].getBoundingClientRect().bottom <= top) lo = mid + 1;
        else hi = mid;
      }
      anchor = rows[lo];
      if (anchor) offset = anchor.getBoundingClientRect().top - top;
    };
    const scroll = () => {
      if (document.hidden) return;
      follow = feed.scrollHeight - feed.clientHeight - feed.scrollTop < 24;
      if (follow) {
        seen = rows.at(-1);
        anchor = undefined;
        if (marker) mark(0);
      } else remember();
    };
    const restore = () => {
      if (follow) feed.scrollTop = feed.scrollHeight;
      else if (anchor && feed.contains(anchor)) {
        const shift =
          anchor.getBoundingClientRect().top - feed.getBoundingClientRect().top - offset;
        if (Math.abs(shift) >= 1) feed.scrollTop += shift;
      }
    };
    const changed = new MutationObserver(() => {
      rows = transcript();
      if (document.hidden && follow && seen && unreadAfter(rows, seen)) follow = false;
      if (follow || !seen || !feed.contains(seen)) {
        follow = true;
        seen = rows.at(-1);
      }
      mark(unreadAfter(rows, seen));
      restore();
    });
    const resized = new ResizeObserver(restore);
    const visibility = () => {
      if (document.hidden) remember();
      else scroll();
    };
    resized.observe(feed);
    changed.observe(feed, { childList: true });
    document.addEventListener("visibilitychange", visibility);
    feed.addEventListener("scroll", scroll);
    feed.addEventListener("load", restore, true);
    restore();
    return () => {
      changed.disconnect();
      resized.disconnect();
      marker?.removeAttribute("data-chat-unread");
      document.removeEventListener("visibilitychange", visibility);
      feed.removeEventListener("scroll", scroll);
      feed.removeEventListener("load", restore, true);
    };
  }, [bar, view]);
  return count;
}

import { useEffect, useRef, useState } from "react";
import { api } from "./api";

type Quote = { id: string; text: string; author: string };
type QuoteCatalog = {
  items: Quote[];
  rotation: { intervalMs: number; transitionMs: number; effect: string };
};
const fallback: Quote = {
  id: "agency-05",
  text: "稳定，是一切美好事物的基石。",
  author: "哈兰·三角",
};
const fallbackCatalog: QuoteCatalog = {
  items: [fallback],
  rotation: { intervalMs: 8000, transitionMs: 700, effect: "scramble" },
};
const glyphs = Array.from("△▲◇▧░▒01アイウエオカキクケコABCDEFGHJKLMNPRSTUVWXYZ");
function scrambled(text: string, progress: number) {
  const chars = Array.from(text);
  const revealed = Math.floor(chars.length * progress);
  return chars
    .map((char, index) =>
      index < revealed || /[\s，。！？、：「」·—]/u.test(char)
        ? char
        : glyphs[Math.floor(Math.random() * glyphs.length)],
    )
    .join("");
}

export function AuthQuote() {
  const [catalog, setCatalog] = useState<QuoteCatalog>(fallbackCatalog);
  const [quote, setQuote] = useState<Quote>(fallback);
  const [display, setDisplay] = useState({ text: fallback.text, author: fallback.author });
  const [changing, setChanging] = useState(false);
  const frame = useRef<number | null>(null);
  useEffect(() => {
    let live = true;
    let controller: AbortController | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = async (attempt: number) => {
      controller = new AbortController();
      timeout = setTimeout(() => controller?.abort(), 8000);
      try {
        const data = await api<QuoteCatalog>("/auth/quotes", { signal: controller.signal });
        if (live && data.items.length) setCatalog(data);
      } catch {
        if (live && attempt < 3) retry = setTimeout(() => void load(attempt + 1), 1500);
      } finally {
        clearTimeout(timeout);
      }
    };
    void load(1);
    return () => {
      live = false;
      clearTimeout(timeout);
      clearTimeout(retry);
      controller?.abort();
    };
  }, []);
  useEffect(() => {
    if (!catalog) return;
    const items = catalog.items;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let current = Math.floor(Math.random() * items.length);
    let timer: ReturnType<typeof setInterval> | undefined;
    const cancel = () => {
      if (frame.current !== null) {
        cancelAnimationFrame(frame.current);
        frame.current = null;
      }
    };
    const settle = () => {
      cancel();
      setQuote(items[current]);
      setDisplay({ text: items[current].text, author: items[current].author });
      setChanging(false);
    };
    const rotate = () => {
      if (items.length < 2) return;
      const choice = Math.floor(Math.random() * (items.length - 1));
      current = choice >= current ? choice + 1 : choice;
      const next = items[current];
      cancel();
      setQuote(next);
      if (motion.matches || document.hidden) {
        settle();
        return;
      }
      setChanging(true);
      const started = performance.now();
      let lastFrame = -Infinity;
      const tick = (now: number) => {
        const progress = Math.min(1, (now - started) / catalog.rotation.transitionMs);
        if (progress === 1) {
          settle();
          return;
        }
        if (now - lastFrame >= 40) {
          setDisplay({
            text: scrambled(next.text, progress),
            author: scrambled(next.author, progress),
          });
          lastFrame = now;
        }
        frame.current = requestAnimationFrame(tick);
      };
      frame.current = requestAnimationFrame(tick);
    };
    const stop = () => {
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    };
    const start = () => {
      if (!document.hidden && timer === undefined)
        timer = setInterval(rotate, catalog.rotation.intervalMs);
    };
    const visibility = () => {
      stop();
      if (document.hidden) settle();
      else start();
    };
    const motionChange = () => {
      if (motion.matches) settle();
    };
    settle();
    start();
    document.addEventListener("visibilitychange", visibility);
    motion.addEventListener("change", motionChange);
    return () => {
      stop();
      cancel();
      document.removeEventListener("visibilitychange", visibility);
      motion.removeEventListener("change", motionChange);
    };
  }, [catalog]);
  return (
    <figure
      className="auth-quote"
      aria-label="机构箴言"
      data-quote-id={quote?.id}
      data-phase={!quote ? "loading" : changing ? "scrambling" : "settled"}
    >
      <div className="auth-quote-label">
        <span className="eyebrow light">AGENCY VOICES / 机构箴言</span>
        <span className="auth-quote-signal" aria-hidden="true">
          ▲
        </span>
      </div>
      <blockquote>
        <span className="visually-hidden">
          {quote ? `「${quote.text}」` : "正在载入机构箴言。"}
        </span>
        <span className={changing ? "is-scrambling" : ""} aria-hidden="true">
          {quote ? `「${display.text}」` : "···"}
        </span>
      </blockquote>
      <figcaption>
        <span className="visually-hidden">{quote ? `——${quote.author}` : ""}</span>
        <span aria-hidden="true">{quote ? `——${display.author}` : "\u00a0"}</span>
      </figcaption>
    </figure>
  );
}

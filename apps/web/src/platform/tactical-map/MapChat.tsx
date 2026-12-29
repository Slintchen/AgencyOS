import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { MessageSquare, Triangle, X } from "lucide-react";
import { createOperationId } from "../api";
import { isBotWhisper } from "../dice-bots/direct";
import { aimed, channelTo, mayShow } from "../scene-chat/channels";
import {
  followMap,
  keepsEnter,
  mergeLines,
  newsIn,
  noAim,
  replyLine,
  spots,
  type Line,
  type RoomChat,
  type Spot,
} from "./chat";
import { ChatEdges } from "./ChatEdges";
import { readSize } from "./chatSize";
import "./map-chat.css";

/** How long new messages stay over the map while the box is closed. */
const LINGER_MS = 10_000;
/** How many of its older lines the box asks about at once, to learn what was changed. */
const ASK = 500;

/** Typing opens the on-screen keyboard, which hides half of a phone: that takes a tap on the input. */
const byTouch = () => matchMedia("(pointer: coarse)").matches;

const ChatLine = memo(function ChatLine({ line, tagged }: { line: Line; tagged: boolean }) {
  const { scene, faction, who, kind, text } = line;
  return (
    <p className="tw-chat-line" data-kind={kind} data-mine={line.mine || undefined}>
      {kind !== "reply" && !line.botPrivate && tagged && (
        <i data-channel={scene ? "scene" : faction ? "faction" : "table"}>
          {scene?.name ?? faction ?? "全局"}
        </i>
      )}
      {who && <b>{who}：</b>}
      {text}
    </p>
  );
});

/**
 * The chat box in the corner of the map. Enter opens it and, with nothing typed, closes it. While
 * it is closed, new messages show as bare text over the map, with those before them, and fade.
 * `stage` is the element the box stands in: null while the map is closed, another one after the
 * map moved to another window. `shown` is the scene on the map.
 */
export function MapChat({
  chat,
  shown,
  stage,
}: {
  chat: RoomChat;
  shown: string | undefined;
  stage: HTMLElement | null;
}) {
  const { listen, closed } = chat;
  const { channels, ready, scope } = chat.channels;
  const active = !!stage;
  const [open, setOpen] = useState(false),
    [formFocus, setFormFocus] = useState(false),
    [lines, setLines] = useState<Line[]>([]),
    [more, setMore] = useState(false),
    [older, setOlder] = useState(false),
    [recent, setRecent] = useState(false),
    [unread, setUnread] = useState(0),
    [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(""),
    [aim, setAim] = useState(noAim),
    [size, resize] = useState(readSize);
  const input = useRef<HTMLInputElement>(null),
    log = useRef<HTMLDivElement>(null),
    typing = useRef(false);
  // Read by callbacks that outlive a render (push, answers, keys).
  const latest = useRef({ chat, open });
  useEffect(() => {
    latest.current = { chat, open };
  });

  // ---- The lines
  const here = useRef<Line[]>([]),
    // When the newest line known was said, also after the list was dropped.
    since = useRef<string>(undefined),
    epoch = useRef(0),
    fade = useRef<number>(undefined);
  const take = useCallback((found: readonly Line[], pushed = false) => {
    const news = newsIn(found, here.current, since.current, pushed);
    here.current = mergeLines(here.current, found);
    const last = here.current.at(-1)?.at ?? "";
    if (since.current === undefined || last > since.current) since.current = last;
    setLines(here.current);
    if (!news.length) return;
    setRecent(true);
    window.clearTimeout(fade.current);
    fade.current = window.setTimeout(() => setRecent(false), LINGER_MS);
    if (!latest.current.open) setUnread((n) => n + news.filter((l) => !l.mine).length);
  }, []);
  /** Loads the newest lines, or those before one. */
  const pull = useCallback(
    async (before?: string) => {
      const at = epoch.current,
        { load, changed } = latest.current.chat;
      const page = await load(before);
      if (at !== epoch.current) return;
      take(page.lines);
      // Only a page that reaches back as far as the list tells whether there is more before it.
      if (before || page.lines[0]?.id === here.current[0]?.id) setMore(page.more);
      if (before || !changed) return;
      const beyond = here.current
        .filter((l) => l.kind !== "reply" && !page.lines.some((p) => p.id === l.id))
        .map((l) => l.id)
        .slice(-ASK);
      if (!beyond.length) return;
      const again = await changed(beyond);
      if (at === epoch.current) take(again);
    },
    [take],
  );
  // The next notice or poll tries again; the room itself tells of a lost connection.
  const follow = useCallback(() => void pull().catch(() => {}), [pull]);
  // Other channels to read: nothing that is here or on its way may stay.
  useEffect(() => {
    epoch.current++;
    here.current = [];
    setLines([]);
    setMore(false);
    if (active) follow();
  }, [active, scope, follow]);
  // Nothing is followed while the map is closed, so nothing said meanwhile is news here.
  useEffect(() => {
    if (!active) return;
    const stop = listen((line) => {
      if (!line) return follow();
      // The room asks for the channels when it gets something from one it does not know, and that
      // loads the lines again.
      const { channels, role } = latest.current.chat;
      if (mayShow(line, channels.channels, role)) take([line], true);
    });
    return () => {
      stop();
      window.clearTimeout(fade.current);
      since.current = undefined;
      setRecent(false);
      setUnread(0);
    };
  }, [active, listen, follow, take]);
  async function loadOlder() {
    setOlder(true);
    try {
      await pull(here.current[0]?.id);
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setOlder(false);
    }
  }

  // ---- Where it speaks
  const writing = busy || !!text.trim();
  useEffect(() => {
    if (ready) setAim((a) => followMap(a, channels, shown, writing));
  }, [ready, channels, shown, writing]);
  const choices = spots(aim);
  // After the end there is nowhere to speak, but the lines of scenes and factions are still there.
  const tagged = choices.length > 1 || lines.some((l) => l.scene || l.faction);
  const target = aimed(aim.target, aim.offered);
  function choose({ key, place }: Spot) {
    const next = { ...aim, target: key };
    // Chosen again, 地点 is the scene on the map, also in the middle of writing.
    setAim(place ? followMap(next, channels, shown, false) : next);
    setFailed("");
    if (!byTouch()) input.current?.focus({ preventScroll: true });
  }

  // ---- Opening and closing
  const show = useCallback((type: boolean) => {
    typing.current = type;
    setOpen(true);
    setUnread(0);
    if (type) input.current?.focus({ preventScroll: true });
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    setFailed("");
    input.current?.blur();
  }, []);
  useLayoutEffect(() => {
    // The newest lines: this list grows upwards, so its scroll position counts from its end.
    if (!open) log.current?.scrollTo({ top: 0 });
    // The input can take the focus only once the box is there.
    else if (typing.current) input.current?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!stage) return;
    const page = stage.ownerDocument,
      frame = stage.closest(".tm") ?? stage;
    // The map was just opened or used; a click elsewhere on the page gives Enter back to it.
    let inMap = true,
      byKeys = false;
    const press = (e: Event) => {
      inMap = frame.contains(e.target as Node);
      byKeys = false;
    };
    const key = (e: globalThis.KeyboardEvent) => {
      const { open, chat } = latest.current,
        leaves = e.key === "Escape";
      if (e.key !== "Enter" && !leaves) {
        if (e.key === "Tab" || e.key.startsWith("Arrow")) byKeys = true;
        return;
      }
      if (e.defaultPrevented || e.repeat || e.isComposing) return;
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      // Escape does nothing on a button, so one reached by the keyboard need not keep it.
      if (!inMap || keepsEnter(e.target as Element, byKeys && !leaves)) return;
      if (page.querySelector('dialog[open], [aria-modal="true"]')) return;
      if (leaves) return open ? close() : undefined;
      e.preventDefault();
      if (open && chat.closed) close();
      else show(true);
    };
    page.addEventListener("pointerdown", press, true);
    page.addEventListener("keydown", key);
    return () => {
      page.removeEventListener("pointerdown", press, true);
      page.removeEventListener("keydown", key);
    };
  }, [stage, show, close]);

  // What the keyboard of a phone leaves in sight, for the box that moves there while one types.
  useEffect(() => {
    const seen = stage?.ownerDocument.defaultView?.visualViewport;
    if (!open || !stage || !seen) return;
    const follow = () => {
      stage.style.setProperty("--seen-top", `${Math.round(seen.offsetTop)}px`);
      stage.style.setProperty("--seen-height", `${Math.round(seen.height)}px`);
    };
    follow();
    seen.addEventListener("resize", follow);
    seen.addEventListener("scroll", follow);
    return () => {
      seen.removeEventListener("resize", follow);
      seen.removeEventListener("scroll", follow);
    };
  }, [open, stage]);

  // ---- Sending
  const operation = useRef<{ key: string; id: string }>(undefined);
  const direct = isBotWhisper(text);
  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const said = text.trimEnd();
    if (!said) return close();
    if (busy) return;
    if (!direct && !ready) return setFailed("聊天频道还在载入，请稍后再发送。");
    if (!direct && !target) return setFailed("原来的频道现在不能发言，请先在下面重新选择。");
    // The same words to the same channel after a lost answer are the same message.
    const key = JSON.stringify([said, direct ? null : target]);
    if (operation.current?.key !== key) operation.current = { key, id: createOperationId() };
    const at = epoch.current;
    setBusy(true);
    setFailed("");
    try {
      const sent = await chat.send(
        said,
        direct || !target ? {} : channelTo(target),
        operation.current.id,
      );
      operation.current = undefined;
      // Whatever was typed behind it meanwhile stays.
      setText((now) => (now.startsWith(text) ? now.slice(text.length) : now));
      log.current?.scrollTo({ top: 0 });
      if (sent?.line && at === epoch.current) take([sent.line], true);
      else follow();
      if (sent?.reply) take([replyLine(since.current ?? "", sent.reply)]);
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function keys(e: KeyboardEvent) {
    // Enter and Escape that end the composition of a word belong to the input method.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (!e.repeat) void submit();
    }
  }

  if (!stage) return null;
  return createPortal(
    <>
      <section
        className="tw-chat"
        data-state={open ? "open" : recent ? "text" : "away"}
        // Pair with :focus-within for browsers without :has(form:focus-within).
        data-form-focus={formFocus || undefined}
        onFocus={(e) => setFormFocus(!!e.target.closest("form"))}
        aria-label="沙盘聊天"
        style={
          {
            "--chat-width": `${size.width}px`,
            "--chat-height": `${size.height}px`,
          } as CSSProperties
        }
        // A button or an edge leaves the focus where it is: in the input, with the keyboard of a
        // phone up.
        onMouseDown={(e) =>
          (e.target as Element).closest("button, .tw-chat-edge") && e.preventDefault()
        }
      >
        <ChatEdges size={size} resize={resize} />
        <div className="tw-chat-log" role="log" aria-label="聊天记录" ref={log}>
          <div>
            {open && more && (
              <button type="button" disabled={older} onClick={() => void loadOlder()}>
                {older ? "正在加载…" : "更早的消息"}
              </button>
            )}
            {lines
              .filter((line) => open || !line.botPrivate)
              .map((line) => (
                <ChatLine key={line.id} line={line} tagged={tagged} />
              ))}
            {open && !lines.length && <p className="tw-chat-line">还没有消息。</p>}
          </div>
        </div>
        {failed && (
          <p className="tw-chat-failed" role="alert">
            {failed}
          </p>
        )}
        <div className="tw-chat-row">
          {closed ? (
            <span>{closed}</span>
          ) : direct ? (
            <span>仅发给骰娘</span>
          ) : (
            <div role="group" aria-label="发到哪个频道">
              {choices.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  aria-pressed={s.key === target}
                  title={s.hint}
                  onClick={() => choose(s)}
                >
                  {s.label}
                  {s.name && <small>{s.name}</small>}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="tw-chat-close"
            title="收起聊天框（Esc）"
            aria-label="收起聊天框"
            onClick={close}
          >
            <X />
          </button>
        </div>
        {!closed && (
          <form onSubmit={(e) => void submit(e)}>
            <input
              ref={input}
              value={text}
              maxLength={chat.limit}
              placeholder="请输入消息"
              aria-label="消息"
              autoComplete="off"
              enterKeyHint="send"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={keys}
            />
            <button
              type="submit"
              title={text.trim() ? "发送（回车）" : "收起聊天框（回车）"}
              aria-label={text.trim() ? "发送" : "收起聊天框"}
              aria-busy={busy}
            >
              <Triangle fill="currentColor" />
            </button>
          </form>
        )}
      </section>
      {!open && (
        <button
          type="button"
          className="tw-chat-open"
          title="打开聊天（回车）"
          aria-label={unread ? `打开聊天，${unread} 条新消息` : "打开聊天"}
          onClick={() => show(!byTouch())}
        >
          <MessageSquare />
          {unread > 0 && <b>{unread > 99 ? "99+" : unread}</b>}
        </button>
      )}
    </>,
    stage,
  );
}

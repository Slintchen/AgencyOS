import { useLayoutEffect, useRef, useState, type HTMLAttributes } from "react";
import { copyBody, quoteOf, withReply, type ChatSource } from "../platform/chat/mobile";
import type { ChannelKey, ChannelTo } from "../platform/scene-chat/channels";
import "./chat30.css";

type Picked = { id: string; scope: string };

export function useChatActions(
  mobile: boolean,
  rows: readonly ChatSource[],
  view: string,
  target: ChannelKey | null,
) {
  const scope = JSON.stringify([mobile, view, target]);
  const [picked, pick] = useState<Picked>();
  const [reply, setReply] = useState<Picked>();
  const timer = useRef<number>(undefined);
  const origin = useRef({ x: 0, y: 0 });
  const cancel = () => window.clearTimeout(timer.current);
  const find = (choice?: Picked) =>
    mobile && choice?.scope === scope ? rows.find((m) => m.id === choice.id) : undefined;
  const selected = find(picked);
  const source = find(reply);
  const quote = source && quoteOf(source, target);
  useLayoutEffect(() => {
    if (!selected || !copyBody(selected)) pick(undefined);
    if (!quote) setReply(undefined);
  }, [selected, quote]);
  useLayoutEffect(() => cancel, [scope]);

  function bind(row: ChatSource): HTMLAttributes<HTMLElement> {
    if (!mobile || !copyBody(row)) return {};
    const open = () => pick({ scope, id: row.id });
    return {
      role: "button",
      tabIndex: 0,
      title: "长按打开消息操作",
      "aria-haspopup": "dialog",
      onPointerDown(e) {
        cancel();
        if (!e.isPrimary || e.button !== 0) return;
        origin.current = { x: e.clientX, y: e.clientY };
        timer.current = window.setTimeout(open, 480);
      },
      onPointerMove(e) {
        if (Math.hypot(e.clientX - origin.current.x, e.clientY - origin.current.y) > 10) cancel();
      },
      onPointerUp: cancel,
      onPointerLeave: cancel,
      onPointerCancel: cancel,
      onContextMenu(e) {
        e.preventDefault();
        cancel();
        open();
      },
      onClick(e) {
        // Assistive technology invokes the button without a pointer gesture.
        if (e.detail === 0) open();
      },
      onKeyDown(e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      },
    };
  }
  return {
    bind,
    compose: (text: string, limit: number, to: ChannelTo = {}) =>
      withReply(text, limit, source, target, to),
    sent: () => setReply((current) => (current === reply ? undefined : current)),
    controls: (
      <>
        {selected && copyBody(selected) && (
          <ChatMenu
            key={selected.id}
            text={copyBody(selected)}
            close={() => pick(undefined)}
            reply={quoteOf(selected, target) ? () => setReply(picked) : undefined}
          />
        )}
        {quote && (
          <div className="chat30-preview">
            <span>回复 {quote}</span>
            <button type="button" onClick={() => setReply(undefined)}>
              取消引用
            </button>
          </div>
        )}
      </>
    ),
  };
}

function ChatMenu({ text, close, reply }: { text: string; close: () => void; reply?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [notice, setNotice] = useState("");
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("已复制");
    } catch {
      setNotice("无法自动复制，请长按上方文字手动复制。");
    }
  }
  return (
    <dialog className="chat30-menu" ref={dialog} aria-label="消息操作" onCancel={close}>
      <p>{text}</p>
      {notice && <div role="status">{notice}</div>}
      <button type="button" onClick={copy}>
        复制
      </button>
      {reply && (
        <button
          type="button"
          onClick={() => {
            const room = dialog.current?.closest(".m2-room");
            dialog.current?.close();
            reply();
            close();
            room
              ?.querySelector<HTMLElement>(
                ".composer textarea, .abyss-composer textarea, .p-chat-compose input",
              )
              ?.focus({ preventScroll: true });
          }}
        >
          引用回复
        </button>
      )}
      <button type="button" onClick={close}>
        取消
      </button>
    </dialog>
  );
}

import { useEffect, useRef, useState, type SetStateAction } from "react";
import { chatDraftKey, readEditorDraft, saveChatDraft, type ChatRoom } from "./chatDrafts";

/** One mounted editor per table/session. A delayed send clears its original target only. */
export function useChatDraft(room: ChatRoom) {
  const { sessionGen, allowed, target } = room;
  const key = chatDraftKey(room);
  const channel = target ?? "pending";
  const [texts, setTexts] = useState<Record<string, string>>({});
  const latest = useRef(texts);
  const savedKey = useRef<string | null>(null);

  useEffect(() => {
    if (!allowed) {
      savedKey.current = null;
      if (Object.keys(latest.current).length) {
        latest.current = {};
        setTexts(latest.current);
      }
      return;
    }
    if (!key || latest.current.table !== undefined) return;
    let cancelled = false;
    void readEditorDraft(key, sessionGen).then((text) => {
      if (!text || cancelled || latest.current.table !== undefined) return;
      savedKey.current = key;
      latest.current = { ...latest.current, table: text };
      setTexts(latest.current);
    });
    return () => {
      cancelled = true;
    };
  }, [allowed, key, sessionGen]);

  function setText(action: SetStateAction<string>) {
    if (!allowed) return;
    const previous = latest.current[channel] ?? "";
    const text = typeof action === "function" ? action(previous) : action;
    if (text === previous) return;
    latest.current = { ...latest.current, [channel]: text };
    setTexts(latest.current);
    // Persist at input time: a killed WebView cannot be relied on to emit pagehide.
    // A desktop editor has no storage key. Switching layouts after restoring a
    // draft must still invalidate the saved copy when that draft is edited/sent.
    if (key) {
      saveChatDraft(key, sessionGen, text);
      savedKey.current = text ? key : null;
    } else if (target === "table" && savedKey.current) {
      saveChatDraft(savedKey.current, sessionGen, "");
      savedKey.current = null;
    }
  }

  return [
    allowed ? (texts[channel] ?? "") : "",
    setText,
    () => saveChatDraft(chatDraftKey({ ...room, mobile: true, target: "table" }), sessionGen, ""),
  ] as const;
}

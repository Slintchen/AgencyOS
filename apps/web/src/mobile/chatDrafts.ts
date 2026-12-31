import { getToken, isCurrentSession, onSessionChange, selectedCompany } from "../api";
import type { RecentRoomKind } from "../platform/recent-room";
import { isBotWhisper } from "../platform/dice-bots/direct";
import { draftTransaction, embeddedDrafts } from "./draftStore";

const preference = "agencyos.mobile.keepDrafts";
const prefix = "agencyos.mobile.chatDraft.v1.";
const lifetime = 24 * 60 * 60 * 1000;

// Only the whole table's ordinary text is eligible. Never serialize a send payload, an
// identity, a quote, a bot command or the contents of a restricted scene/faction.
function ordinaryText(text: unknown): text is string {
  if (typeof text !== "string" || !text.trim() || text.length > 6000) return false;
  const value = text.normalize("NFKC").replace(/[\u200b-\u200f\ufeff]/gu, "");
  return !(
    isBotWhisper(value) ||
    /^\s*[/.\\!]/mu.test(value) ||
    /密码|口令|验证码|邀请码|房间码|好友码|令牌|密钥|私钥|私聊|悄悄话|暗骰|密聊|暗投/u.test(
      value,
    ) ||
    /password|passwd|passcode|token|secret|bearer|authorization|api[-_ ]?key|invite|cookie|admission|otp\b/iu.test(
      value,
    ) ||
    /[rf][ -][a-z0-9]{4}[ -][a-z0-9]{4}|\b[rf][a-z0-9]{8}(?:[a-z0-9]{4})?\b/iu.test(value) ||
    /[a-z0-9_-]{20}|\d{6}|:\/\/|\S+@\S+/iu.test(value)
  );
}

function decode(raw: string | null) {
  if (!raw) return null;
  try {
    const draft = JSON.parse(raw);
    const age = Date.now() - draft.savedAt;
    if (
      Number.isSafeInteger(draft.savedAt) &&
      age >= 0 &&
      age < lifetime &&
      ordinaryText(draft.text)
    )
      return draft.text as string;
  } catch {
    // Invalid records are deleted just like expired records.
  }
  return null;
}

function sweep(all = false) {
  try {
    const store = window.localStorage;
    const removeAll = all || store.getItem(preference) !== "1";
    if (embeddedDrafts()) {
      void draftTransaction((records) => {
        if (removeAll) return records.clear();
        const cursor = records.openCursor();
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          if (!decode(row.value)) row.delete();
          row.continue();
        };
      });
      return;
    }
    for (let i = store.length - 1; i >= 0; i--) {
      const key = store.key(i);
      if (key?.startsWith(prefix) && (removeAll || !decode(store.getItem(key))))
        store.removeItem(key);
    }
  } catch {
    // Browser storage may be unavailable. The in-room editor is still usable.
  }
}

// Installed with the draft session, even when the user logs out from outside a room.
export function watchChatDrafts() {
  const cleanup = () => sweep();
  const clear = () => sweep(true);
  const changed = (event: StorageEvent) => {
    if (event.key === preference && event.newValue !== "1") clear();
  };
  const unsubscribe = onSessionChange(() => {
    if (!getToken()) clear();
  });
  cleanup();
  window.addEventListener("pageshow", cleanup);
  window.addEventListener("focus", cleanup);
  window.addEventListener("agency:drafts-disabled", clear);
  window.addEventListener("storage", changed);
  return () => {
    unsubscribe();
    window.removeEventListener("pageshow", cleanup);
    window.removeEventListener("focus", cleanup);
    window.removeEventListener("agency:drafts-disabled", clear);
    window.removeEventListener("storage", changed);
  };
}

export type ChatRoom = {
  userId?: string;
  sessionGen: number;
  kind: RecentRoomKind;
  id?: string;
  allowed: boolean;
  mobile: boolean;
  target: string | null;
};

export function chatDraftKey({ userId, sessionGen, kind, id, allowed, target, mobile }: ChatRoom) {
  if (!mobile || !userId || !id || !allowed || target !== "table" || !isCurrentSession(sessionGen))
    return null;
  try {
    const branch = kind === "ta" ? selectedCompany() : null;
    return prefix + JSON.stringify([window.location.origin, userId, kind, branch, id, target]);
  } catch {
    return null;
  }
}

export async function readEditorDraft(key: string, sessionGen: number) {
  if (!embeddedDrafts()) return restoreChatDraft(key, sessionGen);
  if (!isCurrentSession(sessionGen)) return null;
  let text: string | null = null;
  const ok = await draftTransaction((store) => {
    const request = store.get(key);
    request.onsuccess = () => {
      text = decode(request.result);
      if (!text && request.result !== undefined) store.delete(key);
    };
  });
  try {
    return ok && isCurrentSession(sessionGen) && window.localStorage.getItem(preference) === "1"
      ? text
      : null;
  } catch {
    return null;
  }
}

export function restoreChatDraft(key: string | null, sessionGen: number) {
  if (!key || !isCurrentSession(sessionGen)) return null;
  try {
    const store = window.localStorage;
    const raw = store.getItem(key);
    const text = store.getItem(preference) === "1" ? decode(raw) : null;
    if (raw && !text) store.removeItem(key);
    return text;
  } catch {
    return null;
  }
}

export function saveChatDraft(key: string | null, sessionGen: number, text: string) {
  if (!key || !isCurrentSession(sessionGen)) return;
  try {
    const store = window.localStorage;
    const record =
      store.getItem(preference) === "1" && ordinaryText(text)
        ? JSON.stringify({ savedAt: Date.now(), text })
        : null;
    if (embeddedDrafts()) {
      if (!record && store.getItem(preference) !== "1") return;
      void draftTransaction((records) => (record ? records.put(record, key) : records.delete(key)));
    } else if (record) store.setItem(key, record);
    else store.removeItem(key);
  } catch {
    // Never prevent typing or sending because storage is full or disabled.
  }
}

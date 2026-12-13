import { useEffect, useRef, useState } from "react";
import { deserialize, fresh, serialize, type DocumentState } from "./files";
import { available, type Size, type Slot } from "./pixels";
import { decodeMini } from "../mini";
import { decodeLook } from "../costume";

const prefix = "agencyos.artist.v1.";
const address = (size: Size, slot: Slot) => `${prefix}${size}.${slot}`;
const entry = new URLSearchParams(location.search).get("look") ?? undefined;
function initial() {
  const size = decodeMini(entry) ? 32 : decodeLook(entry) ? 64 : undefined;
  try {
    const last = localStorage.getItem(prefix + "last")?.split(".");
    const n = size ?? (last?.[0] === "32" ? 32 : 64);
    const part = last?.[1] as Slot;
    return fresh(n, available(n).includes(part) ? part : "hat", entry);
  } catch {
    return fresh(size ?? 64, "hat", entry);
  }
}
// Each style/slot pair owns an independent draft. Changing the model doesn't move the drawing.
export function useDraft() {
  const [doc, set] = useState(initial);
  const [busy, setBusy] = useState(true);
  const [saved, setSaved] = useState(false);
  const [message, notify] = useState("");
  const memory = useRef(new Map<string, DocumentState>());
  const [past, setPast] = useState<DocumentState[]>([]);
  const [future, setFuture] = useState<DocumentState[]>([]);
  const fallback = useRef(doc);
  const failed = useRef(new Set<string>());
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => notify(""), 4600);
    return () => clearTimeout(t);
  }, [message]);
  async function load(next: DocumentState, supplied?: DocumentState, first = false) {
    setBusy(true);
    const key = address(next.size, next.slot);
    try {
      let previous = memory.current.get(key);
      let raw: string | null = null;
      if (!previous) {
        try {
          raw = localStorage.getItem(key);
        } catch {
          setSaved(false);
        }
        if (raw && !supplied) {
          previous = await deserialize(raw);
          if (address(previous.size, previous.slot) !== key) throw Error("草稿规格不匹配");
        }
      }
      if (
        supplied &&
        (previous || raw) &&
        !confirm("打开工程会替换该画风和部件的本机草稿。继续打开？")
      )
        return;
      if (supplied) failed.current.delete(key);
      const resolved = supplied ?? previous ?? next;
      if (first && entry && !resolved.reference) set({ ...resolved, look: next.look });
      else set(resolved);
      setPast([]);
      setFuture([]);
      if (previous && !supplied) notify(`已恢复 ${resolved.name || "本机草稿"}`);
    } catch {
      failed.current.add(key);
      notify("草稿读取失败，请导入备份工程。");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load(fallback.current, undefined, true);
  }, []);
  useEffect(() => {
    if (busy) return;
    const key = address(doc.size, doc.slot);
    memory.current.set(key, doc);
    if (failed.current.has(key)) {
      setSaved(false);
      return;
    }
    try {
      localStorage.setItem(key, serialize(doc));
      localStorage.setItem(prefix + "last", `${doc.size}.${doc.slot}`);
      setSaved(true);
    } catch {
      setSaved(false);
    }
  }, [doc, busy]);
  function edit(change: Partial<DocumentState>) {
    setPast([...past.slice(-49), doc]);
    setFuture([]);
    set({ ...doc, ...change });
  }
  const undo = past.length
    ? () => {
        setFuture([...future, doc]);
        set(past.at(-1)!);
        setPast(past.slice(0, -1));
      }
    : undefined;
  const redo = future.length
    ? () => {
        setPast([...past, doc]);
        set(future.at(-1)!);
        setFuture(future.slice(0, -1));
      }
    : undefined;
  return { doc, saved, busy, setBusy, load, edit, undo, redo, message, notify };
}

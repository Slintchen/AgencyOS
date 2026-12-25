import { isDeepStrictEqual } from "node:util";
import { invalid, missing, stale, type Library } from "./mythos-operations.js";
import { cleanMythosEntry, mythosSheet } from "./mythos-rules.js";
import type { EntryCommand, LibraryCommand, MythosEntry, MythosProgress } from "./mythos-schema.js";

function entryOf(b: EntryCommand | LibraryCommand) {
  if (!b.entry || b.entry.id !== b.entryId) invalid("条目内容和编号必须一致。");
  return cleanMythosEntry(b.entry);
}

export function protectedEntry(c: Library, id: string) {
  return (
    c._mythosVerified?.includes(id) ||
    Object.values(c._mythos ?? {}).some((list) =>
      list.some((item) => item.entryId === id && item.verified),
    )
  );
}

function save(c: Library, entry: MythosEntry) {
  const entries = c.mythos ?? [];
  if (entries.some((item) => item.id === entry.id))
    return entries.map((item) => (item.id === entry.id ? entry : item));
  if (
    c._mythosRemoved?.includes(entry.id) ||
    protectedEntry(c, entry.id) ||
    Object.values(c._mythos ?? {}).some((list) => list.some((p) => p.entryId === entry.id))
  )
    stale("该条目编号已使用，请为新条目另选编号。");
  return [...entries, entry];
}

export function editLibrary(c: Library, b: LibraryCommand) {
  if (c.editLocks?.length || c.enrollmentLocks?.length) stale("报名或参团期间不能自行修改条目。");
  if (protectedEntry(c, b.entryId)) stale("已核验的条目不能自行改写或删除。");
  const version = c.version + 1;
  if (b.action === "save") {
    const mythos = save(c, entryOf(b));
    return { set: { mythos }, card: mythosSheet({ ...c, version, mythos }) };
  }
  if (b.entry) invalid("移除时不应附带条目内容。");
  if (!c.mythos?.some((e) => e.id === b.entryId)) missing();
  const mythos = c.mythos.filter((e) => e.id !== b.entryId);
  return {
    set: { mythos, _mythosRemoved: [...(c._mythosRemoved ?? []), b.entryId] },
    card: mythosSheet({ ...c, version, mythos }),
  };
}

export function editEntries(c: Library, sid: string, b: EntryCommand) {
  const entry = c.mythos?.find((item) => item.id === b.entryId);
  const list = c._mythos?.[sid] ?? [];
  const prior = list.find((p) => p.entryId === b.entryId);
  const set: Record<string, unknown> = {};
  let mythos = c.mythos;
  let next: MythosProgress;
  if (b.action === "grant") {
    if (b.push !== undefined) invalid("核验条目时不能申请孤注。");
    const granted = entryOf(b);
    if (prior?.verified) stale("该条目已在本桌核验。");
    if (
      entry &&
      protectedEntry(c, b.entryId) &&
      !isDeepStrictEqual(cleanMythosEntry(entry), granted)
    )
      stale("已核验的长期条目不能在另一桌改写，请按原内容核验。");
    mythos = save(c, granted);
    set.mythos = mythos;
    set._mythosVerified = [...new Set([...(c._mythosVerified ?? []), b.entryId])];
    next = {
      entryId: b.entryId,
      attempts: 0,
      mastered: false,
      initialReads: 0,
      fullStudies: 0,
      ...prior,
      verified: true,
    };
  } else {
    if (b.entry || (b.action === "cancel" && b.push !== undefined))
      invalid("请勿附带无关的条目或孤注参数。");
    if (!entry) missing();
    if (entry.kind !== "spell" || !prior?.verified) invalid("仅可申请本桌已核验的法术。");
    next = { ...prior };
    if (b.action === "cancel") {
      if (!prior.requested) stale("当前没有待处理的施法申请。");
      delete next.requested;
    } else {
      if (prior.requested) stale("已有待处理的施法申请。");
      if (
        b.push &&
        (prior.mastered || prior.last?.action !== "cast" || prior.last.passed !== false)
      )
        invalid("仅在首次施法检定失败后可以申请一次孤注。");
      next.requested = b.push ? "push" : "cast";
    }
  }
  const progress = prior ? list.map((p) => (p.entryId === b.entryId ? next : p)) : [...list, next];
  set[`_mythos.${sid}`] = progress;
  const card = mythosSheet(
    { ...c, version: c.version + 1, mythos, _mythos: { [sid]: progress } },
    sid,
  );
  return { set, card };
}

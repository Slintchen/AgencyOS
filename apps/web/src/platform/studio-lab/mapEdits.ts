import type { MapSource } from "../../../../../packages/studio-core/mapSource.js";
import type { Chapter, Draft, Saved } from "./local";
import { setResourceLink, setResourcePublic } from "./resources";
import type { Resource } from "./sample";

export type MapEdit = {
  // This is a form snapshot, never a partially saved resource.
  item: Resource;
  source?: MapSource;
  use: NonNullable<Resource["mapUse"]>;
  visible: boolean;
  forkOf?: string;
  replacing?: boolean;
};

export function putResource(
  draft: Draft,
  chapter: Chapter,
  item: Resource,
  visible: boolean,
  forkOf?: string,
): Draft {
  const exists = draft.library.some((r) => r.id === item.id);
  if (!exists && draft.library.length >= 2048) throw Error("资源库已满，请先删除不再使用的资源。");
  if (forkOf && (exists || !chapter.resources.includes(forkOf)))
    throw Error("原地图未关联本章，无法替换。");
  const linked = exists ? chapter : setResourceLink(chapter, item.id, true);
  const next = forkOf
    ? {
        ...setResourcePublic(chapter, forkOf, false),
        resources: chapter.resources.map((id) => (id === forkOf ? item.id : id)),
      }
    : setResourcePublic(linked, item.id, visible);
  return {
    ...draft,
    library: exists
      ? draft.library.map((r) => (r.id === item.id ? item : r))
      : [...draft.library, item],
    chapters: draft.chapters.map((c) => (c.id === chapter.id ? next : c)),
  };
}

export function manuscriptWithMap(
  draft: Draft,
  chapter: Chapter,
  edit: MapEdit,
  source: MapSource,
): Draft {
  const { id, name, detail, image, requires, mapEffects } = edit.item;
  const item: Resource = {
    id,
    kind: "地图",
    name,
    detail,
    ...(image && { image }),
    ...(requires?.length && { requires: [...requires] }),
    // A replacement is a different map, even when its event IDs happen to match.
    ...(!edit.replacing &&
      mapEffects?.length && {
        mapEffects: edit.forkOf ? structuredClone(mapEffects) : mapEffects,
      }),
    mapSource: source,
    mapUse: edit.use,
  };
  return {
    ...putResource(draft, chapter, item, edit.visible, edit.forkOf),
    formatVersion: item.mapEffects?.length
      ? 4
      : draft.formatVersion === 2
        ? 3
        : draft.formatVersion,
  };
}

// Never mistake an in-flight text autosave for the map commit, or use the
// timestamp captured before that write completed.
export async function commitMapDraft(
  next: Draft,
  pending: Promise<boolean> | null,
  lastSaved: () => Saved,
  write: (draft: Draft, expected: number, resources: boolean) => Promise<number>,
): Promise<Saved> {
  if (pending) await pending;
  const last = lastSaved();
  if (last.draft.id !== next.id) throw Error("已切换剧本，请先导出地图。");
  try {
    return { draft: next, time: await write(next, last.time, true) };
  } catch (error) {
    if (error instanceof Error && error.name === "QuotaExceededError")
      throw Error("本机存储空间不足，原稿未改动。", { cause: error });
    throw error;
  }
}

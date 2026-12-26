import type { MapSource } from "../../../../../../packages/studio-core/mapSource.js";
import type { parseMap } from "../../tactical-map/projectFile";
import { setupFromMap } from "../../tactical-map/setup";
import type { Draft } from "../local";
import { mapSourceIssue } from "../resources";
import type { Resource } from "../sample";

async function openSource(source: MapSource) {
  const { openMapSource } = await import("../../tactical-map/projectFile");
  return openMapSource(source);
}

function location(draft: Draft, resource: Resource) {
  const chapters = draft.chapters.flatMap((c, i) =>
    c.resources.includes(resource.id) ? [`第 ${i + 1} 章「${c.title}」`] : [],
  );
  return `地图「${resource.name || resource.id}」（${chapters.join("、") || "未关联章节"}）`;
}

// Snapshot before the first await. Don't copy illustrations or reference-only originals,
// and process one resource at a time even if many chapters point to it.
export async function projectReleaseMaps(
  draft: Draft,
  signal: AbortSignal,
  open: (source: MapSource) => ReturnType<typeof parseMap> = openSource,
): Promise<Draft> {
  signal.throwIfAborted();
  const library = draft.library.map((r) => {
    const issue = mapSourceIssue(r);
    if (issue) throw Error(`${location(draft, r)}：${issue}`);
    const { image: _image, mapSource, mapUse, ...resource } = r;
    // A reference map has no live event steps. Keep its bindings in the original only.
    if (mapUse === "reference") delete resource.mapEffects;
    return mapUse === "setup" ? { ...resource, mapSource, mapUse } : resource;
  });
  const copy: Draft = structuredClone({ ...draft, library });
  for (const resource of copy.library) {
    if (!resource.mapSource) continue;
    try {
      const data = await open(resource.mapSource);
      signal.throwIfAborted();
      delete resource.mapSource;
      delete resource.mapUse;
      resource.setup = await setupFromMap(data);
      signal.throwIfAborted();
    } catch (error) {
      signal.throwIfAborted();
      const reason = error instanceof Error ? error.message : "无法生成实桌模板。";
      throw Error(
        `${location(copy, resource)}：${reason} 请修正地图，或将用途改为「创作参考」后再发布。`,
        { cause: error },
      );
    }
  }
  return copy;
}

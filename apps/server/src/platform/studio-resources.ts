import { z } from "zod";
import { protocolFor } from "../protocol.js";
import type { AnyModule } from "../sdk/index.js";
import { ApiError } from "./errors.js";
import { projectDefinition } from "./tactical-events.js";
import { decoration, scene, sceneKey } from "./tactical-model.js";
import { tacticalSetup, validateSetup, type TacticalSetup } from "./tactical-setup.js";

// References are local to a manuscript. In particular they are not card or table identifiers.
const key = z
  .string()
  .min(1)
  .max(256)
  .refine((id) => id === id.trim());
const references = z.array(key).max(2048).optional();
export const chapterResources = { resources: references, publicResources: references };
export const resourceKinds = ["地图", "人物", "线索"] as const;
const resource = z.strictObject({
  id: key,
  kind: z.enum(resourceKinds),
  name: z.string().trim().min(1).max(256),
  detail: z.string(),
  setup: tacticalSetup.optional(),
  requires: z
    .array(key.regex(/^[^\r\n]+$/))
    .max(64)
    .optional(),
});
export const library = z.array(resource).max(2048).optional();
type Resource = z.infer<typeof resource>;
type References = { resources?: string[]; publicResources?: string[] };

export const invalidResource = (message: string) => new ApiError(400, "STUDIO_RESOURCE", message);
const unavailable = (r: Resource, capability: string) =>
  new ApiError(
    409,
    "STUDIO_DEPENDENCY",
    `资源「${r.name}」需要当前模块不可用的扩展：${capability}`,
  );

/** Check the chosen module, never the union of capabilities installed on this server. */
export function validateResources(
  content: { library?: Resource[]; chapters: (References & { title: string })[] },
  module: AnyModule,
) {
  const assets = content.library ?? [];
  const ids = new Set<string>();
  for (const asset of assets) {
    if (ids.has(asset.id)) throw invalidResource(`资源编号重复：${asset.id}`);
    ids.add(asset.id);
  }
  for (const chapter of content.chapters) {
    const linked = new Set<string>();
    for (const id of chapter.resources ?? []) {
      if (!ids.has(id)) throw invalidResource(`章节「${chapter.title}」缺少资源：${id}`);
      if (linked.has(id)) throw invalidResource(`章节「${chapter.title}」重复引用资源：${id}`);
      linked.add(id);
    }
    const visible = new Set<string>();
    for (const id of chapter.publicResources ?? []) {
      if (!linked.has(id))
        throw invalidResource(`章节「${chapter.title}」不能公开未绑定的资源：${id}`);
      if (visible.has(id)) throw invalidResource(`章节「${chapter.title}」重复公开资源：${id}`);
      visible.add(id);
    }
  }
  const capabilities = new Set(protocolFor([module]).capabilities);
  for (const asset of assets) {
    const requires = asset.requires ?? [];
    if (new Set(requires).size !== requires.length)
      throw invalidResource(`资源「${asset.name}」的扩展依赖重复。`);
    for (const capability of requires)
      if (!capabilities.has(capability)) throw unavailable(asset, capability);
    if (!asset.setup) continue;
    if (asset.kind !== "地图") throw invalidResource(`只有地图可以附带沙盘工程：${asset.name}`);
    if (!module.tables.features?.tacticalMap) throw unavailable(asset, "tacticalMap");
    try {
      validateSetup(asset.setup, module.tables.tactical ?? {});
    } catch (error) {
      if (error instanceof ApiError)
        throw new ApiError(error.status, error.code, `地图「${asset.name}」：${error.message}`);
      throw error;
    }
  }
}

const publicResource = ({ id, kind, name, detail }: Resource) => ({ id, kind, name, detail });

/** Public is a per-chapter choice. Never expose private ids, templates or required capabilities. */
export function publicResources(chapter: References, assets: Resource[] = []) {
  if (!chapter.publicResources?.length || !chapter.resources?.length) return [];
  const visible = new Set(chapter.publicResources);
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  return chapter.resources.flatMap((id) => {
    const asset = visible.has(id) && byId.get(id);
    return asset ? [publicResource(asset)] : [];
  });
}

// Stored documents may grow additional fields. Project even the host's copy, using the ordinary
// map view of scene fields (which strips unknown keys), plus the portable pawn id.
const sceneView = scene.extend({ pawns: z.array(decoration.extend({ id: sceneKey })).optional() });
const slotView = tacticalSetup.shape.slots.element.strip();
export function setupView(setup: TacticalSetup): TacticalSetup {
  return {
    scenes: setup.scenes.map((item) => sceneView.parse(item)),
    slots: setup.slots.map((item) => slotView.parse(item)),
    events: tacticalSetup.shape.events.parse(setup.events.map(projectDefinition)),
    variables: tacticalSetup.shape.variables.parse(
      setup.variables.map((v) => {
        const { id, name, scope, type, initialValue } = v;
        return {
          id,
          name,
          scope,
          type,
          initialValue,
          ...(scope === "scene" ? { scene: v.scene } : {}),
        };
      }),
    ),
    utcOffsetMinutes: setup.utcOffsetMinutes,
  };
}

export function authorLibrary(assets?: Resource[]) {
  if (!assets) return {};
  return {
    library: assets.map((asset) => ({
      ...publicResource(asset),
      ...(asset.setup ? { setup: setupView(asset.setup) } : {}),
      ...(asset.requires ? { requires: asset.requires } : {}),
    })),
  };
}

import { randomUUID } from "node:crypto";
import { ApiError } from "../sdk/index.js";
import { npcInput } from "./npc.js";
import type { Npc } from "./npc-api.js";
import type { StudioEnv, StudioNpcInput, StudioPlan } from "./studio-action-types.js";

export async function planNpc(
  { storage, s, current }: StudioEnv,
  input: StudioNpcInput,
): Promise<StudioPlan> {
  const { resourceId } = input;
  if (!current.resources.some((r) => r.id === resourceId && r.kind === "人物"))
    throw new ApiError(404, "STUDIO_NOT_FOUND", "找不到当前章节的指定资源。");

  async function link(npcId: string): Promise<StudioPlan> {
    const npc = await storage
      .collection<Npc>("coc7Npcs")
      .findOne({ _id: npcId, scenarioId: s._id, keeperId: s.keeperId }, { projection: { _id: 1 } });
    if (!npc) throw new ApiError(404, "COC_NPC", "NPC 不存在。");
    return { kind: "npc", binding: { resourceId, npcId } };
  }

  // A resource belongs to the table's fixed release, not to the chapter that first used it.
  const bound = s._studioNpcs?.find((binding) => binding.resourceId === resourceId);
  if (bound) {
    if (input.mode === "link" && input.npcId !== bound.npcId)
      throw new ApiError(409, "COC_STUDIO_NPC_BOUND", "该人物已关联其他 NPC。");
    return link(bound.npcId);
  }
  if (input.mode === "link") return link(input.npcId);

  // Observers may read ordinary NPCs. Never copy the author's private character detail.
  const npcId = randomUUID();
  const now = new Date();
  return {
    kind: "npc",
    binding: { resourceId, npcId },
    create: {
      ...npcInput.parse({ name: input.name, description: input.description ?? "" }),
      _id: npcId,
      scenarioId: s._id,
      keeperId: s.keeperId,
      version: 0,
      createdAt: now,
      updatedAt: now,
    },
  };
}

import { randomUUID } from "node:crypto";
import { ApiError } from "../sdk/index.js";
import type { Scenario } from "./api.js";
import type {
  StudioClueInput,
  StudioEnv,
  StudioPlan,
  StudioResources,
} from "./studio-action-types.js";
import { hasStudioChapter } from "./studio.js";

export async function planClue(
  { s, current }: StudioEnv,
  input: StudioClueInput,
): Promise<StudioPlan> {
  const resource = current.resources.find((r) => r.id === input.resourceId && r.kind === "线索");
  if (!resource) throw new ApiError(404, "STUDIO_NOT_FOUND", "找不到当前章节的指定资源。");

  // The request schema enforces a nonempty, unique private list. Never silently drop a seat.
  const seats =
    input.audience === "table"
      ? s.participants
      : input.recipientIds.map((id) => s.participants.find((p) => p.userId === id));
  const recipients = seats.map((seat) => {
    if (!seat?.characterId || seat.userId === s.keeperId)
      throw new ApiError(400, "COC_STUDIO_RECIPIENTS", "请选择当前在席的调查员。");
    return { userId: seat.userId, characterId: seat.characterId };
  });
  return {
    kind: "clue",
    clue: {
      id: randomUUID(),
      resourceId: resource.id,
      name: resource.name,
      detail: resource.detail,
      createdAt: new Date(),
      audience: input.audience,
      recipients,
    },
  };
}

export function studioResources(s: Scenario, userId: string): StudioResources {
  if (!s._studio || !s.createdBy)
    throw new ApiError(404, "STUDIO_NOT_FOUND", "找不到可用的剧本或发布版本。");
  if (!hasStudioChapter(s, userId))
    throw new ApiError(403, "STUDIO_ACCESS", "不能查看该桌的剧本资源。");

  const keeper = userId === s.keeperId;
  const card = s.participants.find((p) => p.userId === userId)?.characterId;
  const clues: StudioResources["clues"] = [];
  for (const clue of s._studioClues ?? []) {
    const { recipients } = clue;
    // Even a table handout is a snapshot for the original seats, not a public board object.
    if (
      !keeper &&
      (!card || !recipients.some((r) => r.userId === userId && r.characterId === card))
    )
      continue;
    const { id, name, detail, audience, createdAt, resourceId } = clue;
    clues.push({
      id,
      name,
      detail,
      audience,
      createdAt: createdAt.toISOString(),
      ...(keeper && { resourceId }),
      ...(keeper && audience === "private" && { recipientIds: recipients.map((r) => r.userId) }),
    });
  }
  if (!keeper) return { clues };

  const pending = s._studioPending?.kind === "npc" ? s._studioPending.create._id : undefined;
  const npcs = (s._studioNpcs ?? [])
    .filter(({ npcId }) => npcId !== pending)
    .map(({ resourceId, npcId }) => ({ resourceId, npcId }));
  return { clues, npcs };
}

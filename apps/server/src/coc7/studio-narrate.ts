import { randomUUID } from "node:crypto";
import { ApiError } from "../sdk/index.js";
import type { StudioEnv, StudioNarrateInput, StudioPlan } from "./studio-action-types.js";

export async function planNarration(
  { s, current }: StudioEnv,
  _input: StudioNarrateInput,
): Promise<StudioPlan> {
  const { text } = current;
  if (!text.trim() || text.length > 6000)
    throw new ApiError(409, "COC_STUDIO_NARRATION", "公开正文不能为空或超过 6000 字。");
  return {
    kind: "narrate",
    message: {
      _id: randomUUID(),
      scenarioId: s._id,
      userId: s.keeperId,
      author: "守密人",
      authorRole: "gm",
      kind: "text",
      presentation: "narration",
      visibility: "table",
      content: text,
      createdAt: new Date(),
    },
  };
}

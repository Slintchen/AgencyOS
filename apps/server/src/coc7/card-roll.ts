import { z } from "zod";
import { ApiError } from "../platform/errors.js";
import type { Card } from "./api.js";
import type { DiceBatch } from "../platform/dice/index.js";
import { cocCatalog, fullSkills, statKeys, text, type Stats } from "./rules.js";
import { percentile, type CocRollContext } from "./rolls.js";

export const cardRollSchema = z.object({
  characterId: z.uuid().optional(),
  kind: z.enum(["skill", "attribute", "sanity", "luck"]),
  key: text(50).default(""),
  difficulty: z.enum(["regular", "hard", "extreme"]).default("regular"),
  bonus: z.number().int().min(-2).max(2).default(0),
  purpose: text(500).min(1),
});
/** The check's dice go into `batch`; commit it before storing the returned roll. */
export function rollForCard(
  c: Card,
  b: z.infer<typeof cardRollSchema>,
  batch: DiceBatch,
  context: CocRollContext,
) {
  let target: number, label: string;
  if (b.kind === "attribute") {
    if (!statKeys.includes(b.key as keyof Stats))
      throw new ApiError(400, "COC_ROLL_KEY", "属性不存在。");
    target = c.stats[b.key as keyof Stats];
    label = cocCatalog.statNames[b.key as keyof Stats];
  } else if (b.kind === "skill") {
    const skill = fullSkills(c.profile, c.stats, c.growth).find((sk) => sk.id === b.key);
    if (!skill) throw new ApiError(400, "COC_ROLL_KEY", "技能不存在。");
    target = skill.value;
    label = skill.name + (skill.specialty ? `（${skill.specialty}）` : "");
  } else {
    if (b.bonus || b.difficulty !== "regular")
      throw new ApiError(400, "COC_SPECIAL_ROLL", "理智和幸运使用普通百分骰，不使用奖励／惩罚骰。");
    target = b.kind === "sanity" ? c.resources.san : c.resources.luck;
    label = b.kind === "sanity" ? "理智" : "幸运";
  }
  const { result, records } = percentile(
    batch,
    context,
    target,
    b.difficulty,
    b.bonus,
    `${c.profile.name} · ${label}：${b.purpose}`,
  );
  return {
    roll: {
      ...result,
      kind: b.kind,
      key: b.key,
      characterId: c._id,
      characterName: c.profile.name,
      label,
      purpose: b.purpose,
    },
    diceRollIds: records.map((r) => r._id),
  };
}

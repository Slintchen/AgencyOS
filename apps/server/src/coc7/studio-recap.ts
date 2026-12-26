import type { Scenario } from "./api.js";
import type { StudioResources } from "./studio-action-types.js";
import { studioResources } from "./studio-clues.js";
import { hasStudioChapter } from "./studio.js";

const outcomeLabels = { item: "物品发放", status: "状态裁定", sanity: "理智裁定" };

export type StudioRecap = {
  clues: Pick<StudioResources["clues"][number], "name" | "detail" | "audience" | "createdAt">[];
  outcomes: { kind: keyof typeof outcomeLabels; characterName: string; createdAt: string }[];
};

/** Read only the sealed document: no new release, live sheet, map or suggestion queue. */
export function studioRecap(s: Scenario, userId: string): StudioRecap | undefined {
  if (
    s.status !== "completed" ||
    !s.startOperationId ||
    !s._studio?.releaseId ||
    !hasStudioChapter(s, userId)
  )
    return;

  // Reuse the original account + card recipient check even for table handouts. The
  // export is narrower than the KP handbook: no IDs, recipient list or NPC bindings.
  const clues = studioResources(s, userId).clues.map(({ name, detail, audience, createdAt }) => ({
    name,
    detail,
    audience,
    createdAt,
  }));
  const outcomes: StudioRecap["outcomes"] = [];
  for (const receipt of Object.values(s._suggestions ?? {})) {
    const { state, kind, userId: ownerId, characterId, createdAt } = receipt;
    if (
      state !== "applied" ||
      typeof kind !== "string" ||
      !Object.hasOwn(outcomeLabels, kind) ||
      !ownerId ||
      !characterId ||
      !(createdAt instanceof Date) ||
      !Number.isFinite(createdAt.getTime()) ||
      (userId !== s.keeperId && userId !== ownerId)
    )
      continue;
    const seat = s.participants.find((p) => p.userId === ownerId && p.characterId === characterId);
    if (!seat) continue;
    outcomes.push({ kind, characterName: seat.characterName, createdAt: createdAt.toISOString() });
  }
  return clues.length || outcomes.length ? { clues, outcomes } : undefined;
}

/** Share the display fields between the plain transcript and the streaming HTML archive. */
export function* studioRecapEntries({ clues, outcomes }: StudioRecap) {
  for (const { audience, name, detail, createdAt } of clues) {
    const label = audience === "table" ? "全桌线索" : "私发线索";
    yield { createdAt, label, name, detail };
  }
  for (const { kind, characterName, createdAt } of outcomes)
    yield { createdAt, label: outcomeLabels[kind], name: characterName, detail: "" };
}

export function studioRecapText(s: Scenario, userId: string): string {
  const recap = studioRecap(s, userId);
  if (!recap) return "";
  const lines = Array.from(
    studioRecapEntries(recap),
    ({ createdAt, label, name, detail }) =>
      `[${createdAt}] [${label}] ${name}${detail ? "\n" + detail : ""}`,
  );
  return "\n\n工作室 · 结团复盘\n\n" + lines.join("\n\n");
}

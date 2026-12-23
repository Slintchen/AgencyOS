import { walkSteps } from "../events/tree";
import type { View } from "../live";
import type { TacticalTable } from "../presentation";
import type { TacticalSetup } from "../setup";

export type Candidate = { name: string; setup: TacticalSetup; resourceId?: string };
type ChapterMap = { id: string; name: string; setup: unknown };

export function reviewVersions(map: Pick<View, "version" | "cards" | "scenes">, events: unknown) {
  if (
    !Number.isSafeInteger(map.version) ||
    map.version < 0 ||
    !Array.isArray(map.scenes) ||
    !Array.isArray(map.cards)
  )
    throw Error("无法读取本桌地图。");
  if (
    !record(events) ||
    !Array.isArray(events.definitions) ||
    !Array.isArray(events.runs) ||
    typeof events.revision !== "number" ||
    !Number.isSafeInteger(events.revision) ||
    events.revision < 0
  )
    throw Error("无法读取主持版事件，请确认主持权限。");
  if (events.runs.length) throw Error("本桌已有事件触发，不能再替换地图与事件。");
  return { version: map.version, revision: events.revision, count: events.definitions.length };
}

function check(ok: unknown): asserts ok {
  if (!ok) throw Error("无法读取主持版章节，请刷新桌况并确认主持权限。");
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// Only the host's immutable release contains the private bindings, in chapter order.
export function chapterMaps(value: unknown) {
  check(record(value) && record(value.chapter) && record(value.release));
  const { id, title } = value.chapter;
  const { chapters, library = [] } = value.release;
  check(
    typeof id === "string" &&
      typeof title === "string" &&
      Array.isArray(chapters) &&
      Array.isArray(library),
  );
  const current: unknown = chapters.find((c) => c?.id === id);
  check(record(current));
  const { resources = [] } = current;
  check(Array.isArray(resources) && new Set(resources).size === resources.length);
  const entries = new Map<string, unknown>(library.map((item) => [item?.id, item]));
  check(entries.size === library.length);
  const maps: ChapterMap[] = [];
  for (const resourceId of resources) {
    const item = entries.get(resourceId);
    check(
      typeof resourceId === "string" && resourceId && record(item) && typeof item.name === "string",
    );
    if (item.kind === "地图" && item.setup !== undefined)
      maps.push({ id: resourceId, name: item.name, setup: item.setup });
  }
  return { title, maps };
}

export function playerCards(players: TacticalTable["players"], cards: View["cards"]) {
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  return cards.flatMap(({ id, owner, name }) =>
    owner && names.has(owner) ? [{ id, owner, label: `${name} · ${names.get(owner)}` }] : [],
  );
}

export function requiresTurns(setup: TacticalSetup) {
  return setup.events.some((event) =>
    walkSteps(event.steps).some(
      (step) =>
        step.kind === "tactical_action" && step.action.op === "manage" && step.action.exhaust,
    ),
  );
}

// Don't spread host-side previews into the request. For a release the server re-resolves the ID.
export function installRequest(
  candidate: Candidate,
  version: number,
  revision: number,
  cards: ReturnType<typeof playerCards>,
  picks: ReadonlyMap<string, string>,
) {
  const available = new Set(cards.map((card) => card.id));
  const bindings: { slotId: string; cardId: string }[] = [];
  for (const { id: slotId } of candidate.setup.slots) {
    const cardId = picks.get(slotId);
    if (!cardId || !available.delete(cardId)) return;
    bindings.push({ slotId, cardId });
  }
  const source =
    candidate.resourceId === undefined
      ? { setup: candidate.setup }
      : { resourceId: candidate.resourceId };
  return { version, revision, bindings, ...source };
}

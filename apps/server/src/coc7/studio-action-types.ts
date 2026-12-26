import type { ModuleStorage, StudioCurrentChapter } from "../sdk/index.js";
import type { Message, Scenario } from "./api.js";
import type { Npc } from "./npc-api.js";
import type { StudioResources } from "./studio-action-schema.js";

export type { StudioCurrentChapter } from "../sdk/index.js";
export type {
  StudioClueInput,
  StudioNarrateInput,
  StudioNpcInput,
  StudioResources,
} from "./studio-action-schema.js";

export type StudioBinding = NonNullable<StudioResources["npcs"]>[number];
export type StudioClue = {
  id: string;
  resourceId: string;
  name: string;
  detail: string;
  createdAt: Date;
  audience: "table" | "private";
  recipients: { userId: string; characterId: string }[];
};

export type StudioEnv = { storage: ModuleStorage; s: Scenario; current: StudioCurrentChapter };
export type StudioPlan =
  | { kind: "npc"; binding: StudioBinding; create?: Npc }
  | { kind: "clue"; clue: StudioClue }
  | { kind: "narrate"; message: Message };
export type StudioReceipt = {
  operationId: string;
  fingerprint: string;
  kind: StudioPlan["kind"];
  resultId: string;
};

// A single, complete payload committed together with its receipt. Recovery never
// re-resolves the current chapter or derives a new NPC or message ID.
export type StudioPending = { operationId: string } & (
  { kind: "npc"; create: Npc } | { kind: "narrate"; message: Message }
);

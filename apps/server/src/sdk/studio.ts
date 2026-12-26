import type { AuthUser } from "../platform/accounts.js";
import type { TableProjection } from "../platform/tables.js";
import type { StudioManuscript } from "../platform/scenario-studio.js";
import type {
  MapEffect,
  PublishedAdaptation,
} from "../../../../packages/studio-core/adaptations.js";

/** Store this cursor atomically with a new table, never in a public listing. */
export type ScenarioProgress = { releaseId: string; chapterId: string; version: number };

/** SDK 0.3.10. Host-only snapshot: public text but all linked resources, including
 * hidden ones. Never forward this object to the table or use it as a write grant. */
export type StudioCurrentChapter = ScenarioProgress & {
  text: string;
  resources: { id: string; kind: "人物" | "线索" | "地图"; name: string; detail: string }[];
  /** SDK 0.3.12. Private notes for this chapter and its linked people only. */
  adaptation?: PublishedAdaptation;
};

/** Seats and the cursor must come from the same authoritative table read. */
export type StudioTableState = Pick<
  TableProjection,
  "id" | "module" | "createdBy" | "hostIds" | "participantIds" | "status"
> & {
  /** False for cancelled recruitment. An ended table is not proof that play started. */
  started: boolean;
  scenario: ScenarioProgress;
};

/** SDK 0.3.9. Register on the module's table adapter with `<id>.scenario-studio-v1`. */
export type StudioTableAdapter = {
  /** Optional extra publication constraints. Pure and repeatable; return a reason to refuse. */
  check?(manuscript: StudioManuscript): string | undefined | Promise<string | undefined>;
  /** Null for an unbound, missing or foreign table. Never return a draft. */
  load(tableId: string): Promise<StudioTableState | null>;
  /** SDK 0.3.11. Fence the active table, current host and frozen progress against
   * handover, chapter changes and sealing until the platform CAS completes. The
   * deadline is a MongoDB server time so an interrupted reservation expires. */
  withMapSwitch?(
    change: ScenarioProgress & { tableId: string; hostId: string; tableVersion?: number },
    commit: (until: Date) => Promise<void>,
  ): Promise<boolean>;
  /** Atomically require current host, active status, release and version, then increment
   * the cursor version and set chapterId. False if any precondition no longer holds. */
  advance(change: {
    tableId: string;
    hostId: string;
    releaseId: string;
    version: number;
    chapterId: string;
  }): Promise<boolean>;
};

/** Evidence, not an action. Only actual completed steps on this pinned release.
 * Card ids are tactical ids at trigger time, not a grant to a current seat. */
export type StudioExecution = {
  instanceId: string;
  executionId: string;
  triggeredAt: string;
  origin: string;
  effect: MapEffect;
  bindings: { slotId: string; cardId: string; userId: string }[];
  witnesses: { cardId: string; userId: string }[];
};

export type ModuleStudio = {
  /** Resolve the authenticated creator's own frozen release in this module. Not a grant:
   * the module must still use ctx.grants.startTable and its own launch replay checks. */
  initial(creator: AuthUser, releaseId: string): Promise<ScenarioProgress>;
  /** Read the pinned chapter for the current host of an active, started table in this
   * module. Recheck host, status and cursor atomically with any subsequent write. */
  current(user: AuthUser, tableId: string): Promise<StudioCurrentChapter>;
  /** SDK 0.3.13. Active host only; includes suspended chapter maps but no template or game state. */
  executions?(user: AuthUser, tableId: string): Promise<StudioExecution[]>;
};

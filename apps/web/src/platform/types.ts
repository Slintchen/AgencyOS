// Public DTOs matching contracts/openapi-v1.json (1.11.0).
// Platform UI consumes only these public types and never imports server internals.

import type { RuleDeclaration } from "../../../../packages/studio-core/adaptations.js";

export type { ApiErrorDetail, GrantState, HostGrant, Me, User } from "../api";

export type ProtocolInfo = {
  apiVersion: string;
  contractVersion: string;
  minimumClientContract: string;
  capabilities: string[];
  socketIo: {
    path: string;
    protocolVersion: number;
    engineIoVersion: number;
  };
  deprecationPolicy: string;
};

export type SheetLabels = Record<string, string>;

export type SheetFieldOption = {
  value: string;
  label: SheetLabels;
};

export type SheetFieldType =
  "text" | "number" | "integer" | "choice" | "boolean" | "resource" | "list" | (string & {});

export type SheetField = {
  id: string;
  type: SheetFieldType;
  label: SheetLabels;
  hint: SheetLabels | null;
  computed: boolean;
  see: "table" | "owner" | "hosts";
  edit: "owner" | "host" | "both" | "none";
  min: number | null;
  max: number | null;
  maxLength: number | null;
  multiline: boolean;
  options: SheetFieldOption[] | null;
  maxItems: number | null;
  item: SheetField[] | null;
  default: unknown;
};

export type SheetGroup = {
  id: string;
  label: SheetLabels;
  hint: SheetLabels | null;
  fields: SheetField[];
};

export type SheetAction = {
  id: string;
  label: SheetLabels;
  hint: SheetLabels | null;
  run: "owner" | "host" | "both";
  activeOnly: boolean;
  group: string | null;
  list: string | null;
  params: SheetField[];
};

export type SheetKind = {
  id: string;
  label: SheetLabels;
  hint: SheetLabels | null;
  seat: "required" | "optional" | "none";
  /** Immutable rule-set marker for player or NPC seats (contract 1.37.0). */
  ruleSet?: string;
  creation?: {
    fields: string[];
    presets: { label: SheetLabels; values: Record<string, string | number | boolean> }[];
  };
  /** Hosts may seat their own sheets of this kind as NPCs (contract 1.15.0; absent before). */
  hostSeat?: boolean;
  limit: number;
  groups: SheetGroup[];
  actions: SheetAction[];
};

export type SheetTemplate = {
  format: number;
  language: string;
  kinds: SheetKind[];
};

export type RulesModuleReason = {
  code:
    | "MODULE_START_FAILED"
    | "MODULE_LOAD_FAILED"
    | "MODULE_INVALID"
    | "MODULE_SDK_UNSUPPORTED"
    | "MODULE_CONFLICT";
  message: string;
};

export type ModuleCardAppearance = {
  material?: "ceramic" | "enamel" | "paper" | "pixel";
  coverUrl?: string;
  iconUrl?: string;
  accent?: string;
};

export type RulesModule = {
  id: string | null;
  name: string | null;
  version: string | null;
  sdk: string | null;
  bundled: boolean;
  card?: ModuleCardAppearance;
  state: "running" | "failed" | "refused";
  reason: RulesModuleReason | null;
  capabilities: string[];
  /** A live Studio adapter, not merely a declaration in the module manifest (API 1.51+). */
  studio?: { launch: "generic" | "module"; rules?: RuleDeclaration[] };
  tables: {
    /** Resolved switches, independent of the table lifecycle (API 1.19+). */
    features?: {
      chat: boolean;
      board: boolean;
      rulebooks: boolean;
      autoCombat: boolean;
      tacticalMap: boolean;
      /** Scene channels in the chat, for a table whose map turns them on (API 1.24+). */
      sceneChat?: boolean;
      music: boolean;
    };
    generic: boolean;
    kind: string | null;
    chat: boolean;
    /** The platform's rulebooks at its tables (`tables.rulebooks-v1`); absent on older servers. */
    rulebooks?: boolean;
    /** The server keeps a table's rulebooks after it ends (otherwise it removes them). */
    rulebooksKept?: boolean;
    /** The platform's clue board at its tables (`tables.board-v1`); absent on older servers. */
    board?: boolean;
    spectators: boolean;
    openHosting: {
      policy?: "gm" | "peers";
      supported: boolean;
      enabled: boolean;
    };
  };
  dice: {
    freeRolls: boolean;
  };
  offline: boolean;
  entry: {
    api: string | null;
    web: string | null;
  };
  sheets: SheetTemplate | null;
};

export type NpcCombatLines = Record<"opening" | "halfHp" | "down" | "heal" | "attack", string>;
export type ModuleList = {
  npcLinePresets?: { name: string; lines: NpcCombatLines }[];
  sdk: string;
  modules: RulesModule[];
};

export type GenericTableStatus = "recruiting" | "active" | "ended";

export type GenericTableAccess = {
  host: boolean;
  member: boolean;
  played: boolean;
  secrets: boolean;
  viewer: boolean;
};

export type GenericTable = {
  visibility?: "public" | "unlisted";
  id: string;
  module: string;
  kind: string;
  title: string;
  summary: string;
  status: GenericTableStatus;
  hasScenario?: boolean;
  ruleSet?: string;
  /** Only an explicit true enables multiclass sheets in a module that opts in. */
  allowMulticlass?: boolean;
  private: boolean;
  hosts: { id: string; displayName: string }[];
  players: { id: string; displayName: string; sheetId: string | null }[];
  /** Sheets hosts seated as NPCs, in the order seated (contract 1.15.0; absent before). */
  npcs?: { sheetId: string; owner: { id: string; displayName: string } }[];
  createdBy: string;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  version: number;
  access: GenericTableAccess;
};

export type DiceTerm = {
  sign: 1 | -1;
  count: number;
  sides: number;
  keep: { mode: "highest" | "lowest"; count: number } | null;
  faces: number[];
  kept: boolean[];
};

export type DiceAdjustment = {
  id: string;
  actorId: string;
  purpose: string;
  faces: { term: number; index: number; from: number; to: number }[];
  result: { from: number; to: number } | null;
  createdAt: string;
};

export type DiceVisibility = "table" | "hosts" | "private";

/** A scene of a table's tactical map, as the chat names it. */
export type SceneTag = { id: string; name: string };
/** The channels of a table's map that the caller may use now (`tables.scene-chat-v1`). */
export type TableChannels = {
  /** Whether something can be said in the scenes now. */
  sceneChat: boolean;
  /** `players`: who is there now, told only to those who read every channel. */
  scenes: (SceneTag & { players: string[] | null })[];
  /** Whether something can be said to the factions now: players are in at least two. */
  factionChat: boolean;
  factions: { name: string; players: string[] | null }[];
};

export type DiceRoll = {
  id: string;
  module: string;
  tableId: string | null;
  actorId: string;
  expression: string;
  terms: DiceTerm[];
  modifier: number;
  total: number;
  purpose: string;
  visibility: DiceVisibility;
  createdAt: string;
  adjustments: DiceAdjustment[];
  /** The scene or the faction it was made for; neither for the whole table (API 1.24+). */
  scene?: SceneTag | null;
  faction?: string | null;
};

export type TableMessage = {
  botPrivate?: boolean;
  id: string;
  tableId: string;
  kind: "text" | "system" | "roll";
  authorId: string | null;
  authorName: string | null;
  text: string | null;
  roll: DiceRoll | null;
  createdAt: string;
  /** The scene or the faction it was said to; neither for the whole table (API 1.24+). */
  scene?: SceneTag | null;
  faction?: string | null;
};

export type TableMessagePage = {
  items: TableMessage[];
  more: boolean;
};

export type DiceRollPage = {
  items: DiceRoll[];
  more: boolean;
};

export type SheetTableRef = {
  id: string;
  title: string;
  status: "recruiting" | "active";
  /** Brought by a player, or seated by a host as an NPC (contract 1.15.0; absent before). */
  seat?: "player" | "npc";
  actions: string[];
};

export type Sheet = {
  id: string;
  module: string;
  kind: string;
  name: string;
  owner: { id: string; displayName: string };
  version: number;
  createdAt: string;
  updatedAt: string;
  access: {
    owner: boolean;
    host: boolean;
    secrets: boolean;
  };
  values: Record<string, unknown>;
  editable: string[];
  tables: SheetTableRef[];
  /**
   * Set on a read-only copy a table kept of the sheet when it ended (GET /tables/{id}/sheets of
   * an ended table, its hosts only); null or absent for the live sheet (contract 1.15.0).
   */
  snapshot?: { tableId: string; takenAt: string } | null;
};

export type SheetActionResult = {
  rolls: DiceRoll[];
  messages: TableMessage[];
};

export type Contact = {
  id: string;
  displayName: string;
  role: "player" | "gm";
};

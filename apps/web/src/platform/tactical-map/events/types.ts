import type { Point } from "../model";
import type { Project } from "../scenes";
import type { Sheet } from "../sheets";

// Wire vocabulary of tables.tactical-events-v1. The editor never stores table progress here.
export type Value = string | number | boolean;
export type ValueType = "int" | "float" | "double" | "string" | "boolean";
export type Variable = { id: string; name: string; type: ValueType; initialValue: Value } & (
  { scope: "global"; scene?: never } | { scope: "scene"; scene: string }
);
export type Ref = { variable: string; scene?: string };
export type Compare = Ref & {
  op: "compare";
  comparator: "eq" | "ne" | "lt" | "lte" | "gt" | "gte";
  value: Value;
};
export type Condition =
  | { op: "all" | "any"; conditions: Condition[] }
  | { op: "not"; condition: Condition }
  | { op: "players_in_scene"; scene: string }
  | Compare;
export type Operation =
  { type: "set"; value: Value } | { type: "add" | "subtract"; amount: number } | { type: "toggle" };
export type Trigger = { id: string } & (
  | { type: "manual" }
  | { type: "teleport" }
  | { type: "enter_scene"; scene: string; ids?: string[] }
  | ({ type: "enter_zone"; scene: string; radius: number } & Point)
  | { type: "round"; round: number }
);
export type Audience =
  | { kind: "host" }
  | { kind: "table" }
  | { kind: "scene"; scene: string }
  | { kind: "faction"; scene: string; faction: string }
  | ({ kind: "witnesses"; scene: string } & Point);
export type Action =
  | ({ op: "move"; id: string; scene: string; speed?: number } & Point)
  | {
      op: "manage";
      id: string;
      controller?: string | null;
      faction?: string;
      hidden?: boolean;
      locked?: boolean;
      override?: boolean | null;
      exhaust?: boolean;
      remove?: boolean;
    }
  | { op: "portal"; id: string }
  | { op: "transfer"; scene: string; group: string; ids: string[] }
  | { op: "face"; id: string; facing: number }
  | {
      op: "emotion";
      id: string;
      jump?: boolean;
      icon:
        | ""
        | "!"
        | "?"
        | "spiral"
        | "skull"
        | "heart"
        | "sleep"
        | "anger"
        | "music"
        | "sweat"
        | "dots";
    }
  | ({
      op: "cell";
      scene: string;
      kind:
        | "hide"
        | "reveal"
        | "private"
        | "wall"
        | "passage"
        | "light"
        | "removeLight"
        | "spawn"
        | "removeSpawn"
        | "prop";
      user?: string;
      group?: string;
      range?: number;
      tile?: number;
    } & Point)
  | {
      op: "weather";
      scene: string;
      durationMs?: number;
      weather: "clear" | "rain" | "snow" | "fog" | "storm" | "dust" | "leaves";
      effect: "none" | "flash" | "thunder" | "shake" | "door" | "steps" | "glass" | "fade";
    };
export type Chain = { id: string; steps: Step[] };
export type Branch = Chain & { condition: Condition };
export type Step = { id: string } & (
  | { kind: "presentation"; text: string }
  | { kind: "wait"; durationMs: number }
  | { kind: "action"; action: string; payload: Record<string, unknown> }
  | { kind: "tactical_action"; action: Action }
  | ({ kind: "variable"; operation: Operation } & Ref)
  | { kind: "condition"; branches: Branch[]; else?: Chain }
);
export type Definition = Chain & {
  title: string;
  secretNotes?: string;
  branchGroup?: string;
  lockMovement?: boolean;
  audience: Audience;
  triggers: Trigger[];
};

// Local authoring metadata stays separate from the server definition. Interaction and watch
// are manual-event shortcuts for rehearsal, not fictitious server trigger types.
export type Binding =
  | { kind: "interact"; point: Point; pawnId?: string; range: number }
  | { kind: "watch"; condition: Compare };
export type Script = Definition & {
  home: string;
  binding?: Binding;
  once?: boolean;
  positions?: Record<string, Point>; // @root or a step id, never an array index
};
export type Book = { events: Script[]; variables: Variable[]; utcOffsetMinutes: number };
export const emptyBook: Book = { events: [], variables: [], utcOffsetMinutes: 0 };
export type Selection = { eventId: string; stepId?: string };
export type Issue = Partial<Selection> & { path: string; message: string };
export type Insert = { eventId: string; after?: string; branchId?: string };
export type Trace = Selection & { status: "active" | "done" | "skipped" | "error" };
export type EventTool = "select" | "paint" | "erase";
export type Editor = {
  project: Project;
  sheets?: Sheet[];
  book: Book;
  current?: Script;
  step?: Step;
  issues: Issue[];
  focusIssue?: Issue;
  select: (selection: Selection, inspect?: boolean) => void;
  change: (book: Book, selection?: Selection, inspect?: boolean) => void;
  update: (event: Script, stepId?: string) => void;
  replace: (step: Step) => void;
  remove: (selection: Selection) => void;
  add: (target: Insert) => void;
  connect: (target: Insert, stepId: string) => void;
  variables: () => void;
  notify: (message: string) => void;
  pick: (scene: string, apply: (point: Point) => void) => void;
  picking: boolean;
  picked: (point: Point) => void;
  cancelPick: () => void;
  tool: EventTool;
  setTool: (tool: EventTool) => void;
  markers: boolean;
  toggleMarkers: () => void;
  enter: () => void;
};
export const newId = () => crypto.randomUUID();
export const variableKey = (ref: Ref) => `${ref.scene ?? ""}/${ref.variable}`;
export const variableRef = (v: Variable): Ref =>
  v.scope === "scene" ? { variable: v.id, scene: v.scene } : { variable: v.id };

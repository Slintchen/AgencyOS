import type { Project } from "./project.js";

/** Local keys use the code if present, otherwise the literal author-supplied name. */
export type RuleRef = { module?: string; name?: string; edition?: string };
/** A slot narrows sanity witnesses; it never grants visibility. Losses are notes, not expressions. */
export type MapEffect = { id: string; eventId: string; stepId: string; slotId?: string } & (
  | { kind: "sanity"; source: string; success: string; failure: string }
  | { kind: "item"; name: string; quantity: number }
  | { kind: "status"; condition: "normal" | "unconscious" | "dying" | "dead"; major: boolean }
);
export type MapRule = RuleRef & { version: 1; effects: MapEffect[] };
export type RuleField = {
  key: string;
  label: string;
  type: "text" | "number" | "enum" | "boolean";
  required?: boolean;
  maxLength?: number;
  min?: number;
  max?: number;
  options?: string[];
};
export type RuleDeclaration = {
  edition?: string;
  version: number;
  blocks: RuleField[];
  people: RuleField[];
};
export type RuleValue = { key: string; value: string | number | boolean };
type BlockNotes = { check?: string; difficulty?: string; success?: string; failure?: string };
type PersonNotes = { stats?: string };
type RuleData = RuleRef & { version: number };
export type RuleAdaptation = RuleData & BlockNotes & PersonNotes & { fields?: RuleValue[] };
export type PublishedAdaptation = {
  module: string;
  edition?: string;
  version: number;
  blocks: (BlockNotes & { chapterId: string; blockId: string; fields?: RuleValue[] })[];
  people: (PersonNotes & { resourceId: string; fields?: RuleValue[] })[];
  mapEffects?: (MapEffect & { resourceId: string })[];
};
export type RuleScope = "blocks" | "people";
export function ruleKey(rule: RuleRef): string;
export function ruleLabel(rule: RuleRef): string;
export function ruleIdentity(rule: RuleRef): RuleRef;
export function validModuleCode(value: unknown): value is string;
export function readDeclarations(value: unknown): RuleDeclaration[];
export function adaptationIssue(
  value: unknown,
  scope: RuleScope,
  declaration?: RuleDeclaration,
): string | undefined;
export function adaptationsIssue(value: unknown, scope: RuleScope): string | undefined;
export function mapEffectIssue(value: unknown): string | undefined;
export function mapEffectsIssue(value: unknown): string | undefined;
export function mapEffectReferenceIssue(
  effect: Pick<MapEffect, "eventId" | "stepId" | "slotId">,
  setup: unknown,
): string | undefined;
export function findAdaptation(
  item: { adaptations?: RuleAdaptation[] },
  rule: RuleRef,
): RuleAdaptation | undefined;
export function hasAdaptations(project: Project<unknown>, targetModule?: string): boolean;
/** Omit for all local rules, pass a module ID for release, or null for text documents. */
export function adaptedRules(project: Project<unknown>, targetModule?: string | null): RuleRef[];
export function projectAdaptation(
  project: Project<unknown>,
  rule: RuleRef,
  declaration: RuleDeclaration,
  mapChapter: (id: string) => string,
  targetModule: string,
): PublishedAdaptation;

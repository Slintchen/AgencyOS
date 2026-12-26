import type { MapRule, RuleAdaptation, RuleRef } from "./adaptations.js";
import type { MapSource } from "./mapSource.js";

export const kinds: readonly ["公开描述", "主持笔记", "人物对白", "分支选择", "演出提示"];
export type Kind = (typeof kinds)[number];
export type Block = {
  id: string;
  kind: Kind;
  text: string;
  target?: string;
  adaptations?: RuleAdaptation[];
};
export type Chapter = {
  id: string;
  title: string;
  blocks: Block[];
  resources: string[];
  publicResources?: string[];
};
export type Resource<Setup> = {
  id: string;
  kind: "地图" | "人物" | "线索";
  name: string;
  detail: string;
  image?: string;
  requires?: string[];
  setup?: Setup;
  mapSource?: MapSource;
  mapUse?: "reference" | "setup";
  mapEffects?: MapRule[];
  adaptations?: RuleAdaptation[];
};
export type RuleTag = RuleRef & { primary?: boolean };
export type ProjectInfo = {
  author?: string;
  version?: string;
  language?: string;
  description?: string;
};
export type ProjectHeader = { formatVersion: 2 | 3 | 4; info: ProjectInfo; rules: RuleTag[] };
export type Project<Setup> = ProjectHeader & {
  id: string;
  title: string;
  chapters: Chapter[];
  outline: string;
  appendix: string;
  library: Resource<Setup>[];
};
export function emptyHeader(): ProjectHeader;
export function readHeader(value: unknown): ProjectHeader;
export function mapResourceIssue(
  resource: unknown,
  version: unknown,
  portable?: boolean,
): string | undefined;
export function projectAdaptationsIssue(project: {
  formatVersion?: unknown;
  library: { name: string; kind: string; adaptations?: unknown; mapEffects?: unknown }[];
  chapters: { title: string; blocks: { adaptations?: unknown; mapEffects?: unknown }[] }[];
}): string | undefined;
export function validRequirement(value: unknown): value is string;
export function projectInfoIssue(info: ProjectInfo, rules: RuleTag[]): string | undefined;
export function ruleTargetHint(rules: RuleTag[], moduleId: string): string | undefined;
export function readProject<Setup>(
  value: unknown,
  id: string,
  isSetup: (value: unknown) => value is Setup,
): Project<Setup>;

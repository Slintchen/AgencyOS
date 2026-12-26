import type { RuleRef } from "./adaptations.js";
import type { Project } from "./project.js";

export type Audience = "host" | "player";
export type DocumentOptions = {
  audience: Audience;
  chapterIds: readonly string[];
  locale?: "zh" | "en";
  /** GM only. Omit for no annotations. Handouts never read this selection or adaptation data. */
  adaptation?: RuleRef;
};
export type DocumentBlock = {
  /** Start a section at 2. Page-break before each section except the first (with title/warning). */
  level: 2 | 3;
  title: string;
  /** Plain text. A newline within a paragraph is a line break. */
  paragraphs: string[];
};
export type ProjectDocument = {
  audience: Audience;
  title: string;
  warning?: string;
  fileStem: string;
  blocks: DocumentBlock[];
};

/** Throws on invalid selection or ambiguous disclosure; never falls back to the full manuscript. */
export function projectDocument(
  project: Project<unknown>,
  options: DocumentOptions,
): ProjectDocument;

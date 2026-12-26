import { chapterView, type ChapterView } from "../platform/chapter-resources";
import { chapterRuleReader, type ChapterRules } from "../platform/chapter-rules";

type Resource = ChapterView["resources"][number];
export type HandbookReaderProps = Readonly<{
  tableId: string;
  session: number;
  active: boolean;
}>;
export type HandbookActionsProps = Readonly<{
  tableId: string;
  session: number;
  version: number;
  chapterId: string;
  text: string;
  resources: Resource[];
  participants: { userId: string; displayName: string }[];
  refresh: () => void;
}>;

type Page = Pick<ChapterView, "id" | "title" | "text" | "resources"> & {
  notes: string;
  secrets: Resource[];
  rules?: ChapterRules;
  branches: { text: string; target: string }[];
};
export type Handbook = {
  edition: { title: string; revision: number };
  version: number;
  current: Page;
  chapters: Page[];
};
export type ChapterChange = { chapterId: string; version: number };

function check(valid: unknown): asserts valid {
  if (!valid) throw Error("主持手册不完整，请重新读取。");
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function references(ids: unknown = []): string[] {
  check(Array.isArray(ids) && ids.every((id) => typeof id === "string" && id));
  check(new Set(ids).size === ids.length);
  return ids;
}

// Only the keeper calls this. Never retain the release, its library, map setups or raw blocks.
// The live passage comes from the public table projection, *not* the manuscript's cached text.
export function handbookView(data: unknown, live = chapterView(data, true)): Handbook {
  const { host } = live;
  check(host?.edition && record(data) && record(data.release) && data.release.module === "coc7");
  const { chapters, library = [] } = data.release;
  check(Array.isArray(chapters) && Array.isArray(library));
  const ids = new Set(host.chapters.map(({ id }) => id));
  check(ids.size === chapters.length && !ids.has(""));
  const assets = new Map<string, Resource>();
  for (const entry of library) {
    check(record(entry));
    const { id, kind, name, detail } = entry;
    check(
      typeof id === "string" &&
        !assets.has(id) &&
        (kind === "人物" || kind === "线索" || kind === "地图") &&
        typeof name === "string" &&
        typeof detail === "string",
    );
    assets.set(id, { id, kind, name, detail });
  }

  const previewRules = chapters.length > 1 ? chapterRuleReader(data.release) : undefined;
  const pages = chapters.map((entry, index): Page => {
    check(record(entry));
    const { id, title } = host.chapters[index];
    const { text, hostNotes, blocks = [] } = entry;
    check(typeof text === "string" && typeof hostNotes === "string" && Array.isArray(blocks));
    const branches: Page["branches"] = [];
    for (const block of blocks) {
      check(record(block));
      if (block.kind !== "分支选择") continue;
      check(
        typeof block.text === "string" && typeof block.target === "string" && ids.has(block.target),
      );
      branches.push({ text: block.text, target: block.target });
    }
    if (id === live.id) {
      return {
        id,
        title: live.title,
        text: live.text,
        notes: host.notes,
        resources: live.resources,
        secrets: host.secrets,
        ...(host.rules && { rules: host.rules }),
        branches,
      };
    }

    const resources: Resource[] = [];
    const secrets: Resource[] = [];
    const visible = new Set(references(entry.publicResources));
    for (const key of references(entry.resources)) {
      const item = assets.get(key);
      check(item);
      if (visible.delete(key)) resources.push(item);
      else secrets.push(item);
    }
    check(!visible.size);
    const rules = previewRules?.(entry, assets);
    return {
      id,
      title,
      text,
      notes: hostNotes,
      resources,
      secrets,
      branches,
      ...(rules && { rules }),
    };
  });
  const current = pages.find((page) => page.id === live.id);
  check(current);
  return { edition: host.edition, version: host.version, current, chapters: pages };
}

/** A preview never carries write authority across a progress change (including A → B → A). */
export function canChangeChapter(book: Handbook, change: ChapterChange) {
  return (
    change.version === book.version &&
    change.chapterId !== book.current.id &&
    book.chapters.some(({ id }) => id === change.chapterId)
  );
}

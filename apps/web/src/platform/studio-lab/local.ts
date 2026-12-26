import {
  emptyHeader,
  kinds,
  readProject,
  type Block,
  type Chapter,
  type Kind,
  type Project,
} from "../../../../../packages/studio-core/project.js";
import { isTacticalSetup, jailSetup, type TacticalSetup } from "../tactical-map/setup";
import { playerResources } from "./resources";
import { sample, resources, type Resource } from "./sample";
export { kinds, type Kind, type Block, type Chapter };
export {
  projectInfoIssue,
  ruleTargetHint,
  type ProjectInfo,
  type RuleTag,
} from "../../../../../packages/studio-core/project.js";
export type Draft = Project<TacticalSetup>;
export const block = (kind: Kind, text = ""): Block => ({ id: crypto.randomUUID(), kind, text });
export const chapter = (title = "新章节", text = "", notes = ""): Chapter => ({
  id: crypto.randomUUID(),
  title,
  blocks: [block("公开描述", text), block("主持笔记", notes)],
  resources: [],
});
export function draft(example = false): Draft {
  const d: Draft = {
    ...emptyHeader(),
    id: crypto.randomUUID(),
    title: "未命名剧本",
    chapters: [chapter("第一幕")],
    outline: "",
    appendix: "",
    library: [],
  };
  if (example) {
    d.title = sample.title;
    // Attach the playable map only to new examples, never to a restored project.
    d.library = resources.map((r) => (r.id === "cell" ? { ...r, setup: jailSetup() } : { ...r }));
    d.chapters = sample.chapters.map((c) => ({
      ...chapter(c.title, c.text, c.hostNotes),
      resources: [...c.resources],
      ...(c.publicResources ? { publicResources: [...c.publicResources] } : {}),
    }));
    d.outline =
      "## 雾港来信\n\n一封未寄出的信，将三位旅人引向同一座灯塔。\n\n- 从地下牢房脱身\n- 寻找旧旅馆的证人\n- 在第三声雾笛之前抵达灯塔";
    d.appendix =
      "## 时间线\n\n- 22:00　末班船离港\n- 23:15　灯塔熄灭\n\n## 主持备忘\n\n钥匙只能打开信箱。";
    d.chapters[0].blocks.push({ ...block("分支选择", "前往旧旅馆"), target: d.chapters[1].id });
  }
  return d;
}
function validateDraft(value: unknown, id: string): Draft {
  return readProject(value, id, isTacticalSetup);
}
export function parseDraft(raw: string): Draft {
  return validateDraft(JSON.parse(raw.trimStart()), crypto.randomUUID());
}
// Decode untrusted images before creating a local copy. Ordinary text edits
// and autosaves never need to load the editor or decode maps.
export async function verifyDraftMaps(draft: Draft) {
  for (const resource of draft.library) {
    if (!resource.mapSource) continue;
    try {
      const { openMapSource } = await import("../tactical-map/projectFile");
      await openMapSource(resource.mapSource);
    } catch (error) {
      throw Error(
        `地图「${resource.name}」：${error instanceof Error ? error.message : "无法读取素材"}`,
        { cause: error },
      );
    }
  }
}
export function importStudioFile(name: string, text: string): Draft {
  if (/\.json$/i.test(name)) return parseDraft(text);
  if (!/\.(md|txt)$/i.test(name)) throw Error("请选择 .json 剧本工程或 .md、.txt 正文文件。");
  return { ...draft(), title: name.replace(/\.[^.]+$/, ""), chapters: importMarkdown(text) };
}
// An opaque marker keeps the private data in the project, never in a Markdown exchange.
const marker = (id: string) => encodeURIComponent(JSON.stringify(id));
export function toSource(blocks: Block[]) {
  return blocks
    .map((b) => {
      const target = b.target ? " " + b.target : "";
      const link = b.adaptations?.length ? " @" + marker(b.id) : "";
      return `<!-- AgencyOS ${b.kind}${target}${link} -->\n${b.text}`;
    })
    .join("\n\n");
}
export function fromSource(text: string, chapters: Chapter[], original: Block[] = []): Block[] {
  const retained = new Map(
    original.filter((b) => b.adaptations?.length).map((b) => [marker(b.id), b]),
  );
  const parts = text.replace(/\r\n/g, "\n").split(/\n\n(?=<!-- AgencyOS )/);
  const result = parts.map((part) => {
    const header = /^<!-- AgencyOS (\S+)(?: ([\w-]+))?(?: @(\S+))? -->\n/.exec(part);
    if (
      !header ||
      !kinds.includes(header[1] as Kind) ||
      (header[2] && !chapters.some((c) => c.id === header[2])) ||
      part.slice(header[0].length).includes("<!-- AgencyOS ")
    )
      throw Error("请保留每块的起始标记和块间空行，检查分支目标。");
    const content = part.slice(header[0].length);
    const ref = header[3];
    if (!ref) return { ...block(header[1] as Kind, content), target: header[2] };
    const prior = retained.get(ref);
    if (!prior || prior.kind !== header[1])
      throw Error("适配标记重复、不属于本章或内容块类型已改变，请保留原始标记。");
    retained.delete(ref);
    return { ...prior, text: content, target: header[2] };
  });
  if (retained.size) throw Error("缺少带规则适配的内容块。请恢复 @ 标记，或先在编辑器中确认删除。");
  return result;
}
export function importMarkdown(text: string) {
  // Refuse JSON object prefixes (also inside arrays) even for truncated or renamed backups.
  // Leading whitespace includes the UTF-8 BOM; never fall back to making a project public.
  if (/^\s*(?:\[\s*)*\{\s*"/.test(text))
    throw Error(
      "疑似 JSON 工程或备份，不能导入为公开正文。剧本工程请使用 .json 后缀，地图请从资源库导入。",
    );
  if (text.includes("<!-- AgencyOS "))
    throw Error("这个文件带有内容块标记，请通过章节操作的整章纯文本编辑器导入，避免公开主持笔记。");
  const sections = text
    .replace(/\r\n/g, "\n")
    .trim()
    .split(/\n(?=# [^#])/);
  return sections.map((s) => {
    const m = /^# (.+)(?:\n|$)/.exec(s);
    return chapter(m ? m[1].trim() : "导入的章节", m ? s.slice(m[0].length).trim() : s);
  });
}
export function visible(blocks: Block[]) {
  return blocks.filter((b) => ["公开描述", "人物对白", "分支选择"].includes(b.kind));
}
export function playerChapters(chapters: Chapter[], library: Resource[] = []) {
  const assets = new Map(library.map((r) => [r.id, r]));
  return chapters.map((chapter) => {
    const disclosed = playerResources(chapter, assets);
    return {
      id: chapter.id,
      title: chapter.title,
      blocks: visible(chapter.blocks).map(({ id, kind, text }) => ({ id, kind, text })),
      ...(disclosed.length ? { resources: disclosed } : {}),
    };
  });
}
export type PlayerChapter = ReturnType<typeof playerChapters>[number];
export function copyDraft(source: Draft, title: string): Draft {
  // A chapter ID is scoped to its project. Keep it stable for Markdown round trips
  // and branch targets, but never share a mutable object with the source.
  return { ...structuredClone(source), id: crypto.randomUUID(), title };
}
export type Position = { chapterId: string; page?: "outline" | "appendix" };
export function remember(id: string, position: Position) {
  try {
    localStorage.setItem("agencyos.studio.position." + id, JSON.stringify(position));
    localStorage.setItem("agencyos.studio.current", id);
  } catch {
    /* IndexedDB content does not depend on this preference. */
  }
}
export function lastPosition(d: Draft) {
  try {
    const v = JSON.parse(localStorage.getItem("agencyos.studio.position." + d.id) ?? "null");
    return {
      index: Math.max(
        0,
        d.chapters.findIndex((c) => c.id === v?.chapterId),
      ),
      page:
        v?.page === "outline" || v?.page === "appendix" ? (v.page as Position["page"]) : undefined,
    };
  } catch {
    return { index: 0, page: undefined };
  }
}
export function recentId(entries: Entry[]) {
  try {
    const current = localStorage.getItem("agencyos.studio.current");
    if (current && entries.some((e) => e.id === current)) return current;
  } catch {
    /* Fall back to the last saved draft. */
  }
  return entries[0]?.id;
}
export type Saved = { draft: Draft; time: number };
export type Entry = { id: string; title: string; time: number; chapterCount?: number };
function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("agencyos.studio.local", 1);
    req.onupgradeneeded = () => {
      for (const store of ["index", "text", "library"]) req.result.createObjectStore(store);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function list() {
  const db = await database();
  try {
    return await new Promise<Entry[]>((resolve, reject) => {
      const q = db.transaction("index").objectStore("index").getAll();
      q.onerror = () => reject(q.error);
      q.onsuccess = () => resolve((q.result as Entry[]).sort((a, b) => b.time - a.time));
    });
  } finally {
    db.close();
  }
}
export async function load(id: string) {
  const db = await database();
  try {
    return await new Promise<Saved>((resolve, reject) => {
      const tx = db.transaction(["index", "text", "library"]);
      const meta = tx.objectStore("index").get(id),
        text = tx.objectStore("text").get(id),
        lib = tx.objectStore("library").get(id);
      tx.oncomplete = () => {
        if (!meta.result || !text.result || !lib.result) return reject(Error("本机工程不完整"));
        try {
          const draft = validateDraft({ ...text.result, library: lib.result }, id);
          resolve({ draft, time: meta.result.time });
        } catch (error) {
          reject(error);
        }
      };
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function saveLocal(d: Draft, expected: number, writeResources: boolean) {
  const db = await database();
  try {
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(["index", "text", "library"], "readwrite");
      const index = tx.objectStore("index");
      const q = index.get(d.id);
      const time = Math.max(Date.now(), expected + 1);
      tx.onabort = () => reject(tx.error ?? Error("其他标签页已更新，请先导出本机副本。"));
      tx.oncomplete = () => resolve(time);
      q.onsuccess = () => {
        if ((q.result?.time ?? 0) !== expected) {
          tx.abort();
          return;
        }
        const { library, ...text } = d;
        index.put({ id: d.id, title: d.title, time, chapterCount: d.chapters.length }, d.id);
        tx.objectStore("text").put(text, d.id);
        if (writeResources || !expected) tx.objectStore("library").put(library, d.id);
      };
    });
  } finally {
    db.close();
  }
}

import { isTacticalSetup, jailSetup } from "../tactical-map/setup";
import { playerResources, validRequirement } from "./resources";
import { sample, resources, type Resource } from "./sample";
export const kinds = ["公开描述", "主持笔记", "人物对白", "分支选择", "演出提示"] as const;
export type Kind = (typeof kinds)[number];
export type Block = { id: string; kind: Kind; text: string; target?: string };
export type Chapter = {
  id: string;
  title: string;
  blocks: Block[];
  resources: string[];
  publicResources?: string[];
};
export type Draft = {
  id: string;
  title: string;
  chapters: Chapter[];
  outline: string;
  appendix: string;
  library: Resource[];
};
export const block = (kind: Kind, text = ""): Block => ({ id: crypto.randomUUID(), kind, text });
export const chapter = (title = "新章节", text = "", notes = ""): Chapter => ({
  id: crypto.randomUUID(),
  title,
  blocks: [block("公开描述", text), block("主持笔记", notes)],
  resources: [],
});
export function draft(example = false): Draft {
  const d: Draft = {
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
  const d = value as Draft;
  function onlyKeys(item: object, keys: string[]) {
    return !Array.isArray(item) && Object.keys(item).every((key) => keys.includes(key));
  }
  function check(yes: unknown, reason = "请检查文件版本和资源"): asserts yes {
    if (!yes) throw Error(`工程内容无效，${reason}。`);
  }
  const str = (v: unknown) => typeof v === "string";
  const uniqueStrings = (v: unknown): v is string[] =>
    Array.isArray(v) && v.every(str) && new Set(v).size === v.length;
  check(
    d &&
      typeof d === "object" &&
      onlyKeys(d, ["id", "title", "chapters", "outline", "appendix", "library"]) &&
      (d.id === undefined || str(d.id)) &&
      str(d.title) &&
      str(d.appendix) &&
      str(d.outline) &&
      Array.isArray(d.chapters) &&
      d.chapters.length &&
      d.chapters.every((c) => c && str(c.id)) &&
      Array.isArray(d.library) &&
      d.library.every((r) => r && str(r.id)),
  );
  const ids = new Set(d.chapters.map((c) => c.id));
  const assets = new Set(d.library.map((r) => r.id));
  check(ids.size === d.chapters.length && assets.size === d.library.length);
  for (const r of d.library) {
    check(
      onlyKeys(r, ["id", "kind", "name", "detail", "image", "requires", "setup"]) &&
        str(r.name) &&
        str(r.detail) &&
        ["地图", "人物", "线索"].includes(r.kind) &&
        (r.image === undefined ||
          r.image === "" ||
          (str(r.image) && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(r.image))),
    );
    check(
      r.requires === undefined ||
        (uniqueStrings(r.requires) &&
          r.requires.length <= 64 &&
          r.requires.every(validRequirement)),
      `「${r.name}」的扩展依赖无效或重复`,
    );
    check(
      r.setup === undefined || (r.kind === "地图" && isTacticalSetup(r.setup)),
      `「${r.name}」的沙盘工程格式无效`,
    );
  }
  for (const c of d.chapters) {
    check(
      onlyKeys(c, ["id", "title", "blocks", "resources", "publicResources"]) &&
        str(c.title) &&
        Array.isArray(c.blocks) &&
        c.blocks.length &&
        c.blocks.every((b) => b && str(b.id)) &&
        new Set(c.blocks.map((b) => b.id)).size === c.blocks.length,
    );
    check(uniqueStrings(c.resources), `「${c.title}」的资源引用无效或重复`);
    for (const ref of c.resources) check(assets.has(ref), `「${c.title}」找不到资源 ${ref}`);
    const linked = new Set(c.resources);
    check(
      c.publicResources === undefined ||
        (uniqueStrings(c.publicResources) && c.publicResources.every((ref) => linked.has(ref))),
      `「${c.title}」的公开资源重复或未关联`,
    );
    for (const b of c.blocks)
      check(
        onlyKeys(b, ["id", "kind", "text", "target"]) &&
          str(b.text) &&
          kinds.includes(b.kind) &&
          (b.target === undefined || (str(b.target) && (!b.target || ids.has(b.target)))),
      );
  }
  return {
    id,
    title: d.title,
    chapters: d.chapters,
    library: d.library,
    outline: d.outline,
    appendix: d.appendix,
  };
}
export function parseDraft(raw: string): Draft {
  return validateDraft(JSON.parse(raw.trimStart()), crypto.randomUUID());
}
export function importStudioFile(name: string, text: string): Draft {
  if (/\.json$/i.test(name)) return parseDraft(text);
  if (!/\.(md|txt)$/i.test(name)) throw Error("请选择 .json 剧本工程或 .md、.txt 正文文件。");
  return { ...draft(), title: name.replace(/\.[^.]+$/, ""), chapters: importMarkdown(text) };
}
// Plain text exchanges use a section per block. Unknown headers stop import instead of exposing notes.
export function toSource(blocks: Block[]) {
  return blocks
    .map((b) => `<!-- AgencyOS ${b.kind}${b.target ? " " + b.target : ""} -->\n${b.text}`)
    .join("\n\n");
}
export function fromSource(text: string, chapters: Chapter[]) {
  const parts = text.replace(/\r\n/g, "\n").split(/\n\n(?=<!-- AgencyOS )/);
  return parts.map((part) => {
    const header = /^<!-- AgencyOS (\S+)(?: ([\w-]+))? -->\n/.exec(part);
    if (
      !header ||
      !kinds.includes(header[1] as Kind) ||
      (header[2] && !chapters.some((c) => c.id === header[2])) ||
      part.slice(header[0].length).includes("<!-- AgencyOS ")
    )
      throw Error("请保留每块的起始标记和块间空行，检查分支目标。");
    return { ...block(header[1] as Kind, part.slice(header[0].length)), target: header[2] };
  });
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
      blocks: visible(chapter.blocks).map(({ id, kind, text, target }) => ({
        id,
        kind,
        text,
        ...(kind === "分支选择" && target ? { target } : {}),
      })),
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

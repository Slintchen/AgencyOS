import { manages } from "./branches.js";
import type { FastifyInstance } from "fastify";
import { ApiError, type AuthUser } from "../sdk/index.js";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { pinyin } from "pinyin-pro";
import { z } from "zod";

const rootFile = (path: string) => fileURLToPath(new URL("../../../../" + path, import.meta.url));
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const normalize = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
const plain = (value: string) =>
  value
    .replace(/<!--[^]*?-->/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
const categoryLabels: Record<string, string> = {
  rules: "基础规则",
  preparation: "游戏准备",
  anomalies: "异常",
  realities: "现实身份",
  competencies: "职能",
  supplies: "补给",
  gm: "GM 信息",
  playwall: "受限文档",
  missions: "任务模组",
  print: "可打印文档",
  legacy: "补充资料 · 旧译",
};
type CatalogItem = {
  id: string;
  title: string;
  url: string;
  path: string[];
  docId: number;
  visibility?: "public" | "gm" | "playwall";
  category?: string;
  code?: string | null;
  recommendedAfterFirstMission?: boolean;
};
type Captured = CatalogItem & {
  capturedAt: string;
  markdown: string;
  plainText: string;
  headings: string[];
  sha256: string;
};
export type ArchiveSourceInfo = {
  title: string;
  url: string;
  capturedAt: string;
  sha256: string;
  sourceId: string;
  sourceCommit?: string;
};
export type ArchiveRecord = {
  id: string;
  title: string;
  category: string;
  categoryLabel: string;
  path: string[];
  source: "yuque" | "legacy";
  visibility: "public" | "playwall" | "gm";
  code: string | null;
  recommendedAfterFirstMission: boolean;
  markdown: string;
  headings: string[];
  sourceInfo: ArchiveSourceInfo;
};
type Segment = { heading: string; text: string; normalized: string };
type Indexed = ArchiveRecord & {
  titleKey: string;
  titlePinyin: string;
  titleInitials: string;
  bodyKey: string;
  segments: Segment[];
};
type Alias = { label: string; aliases: string[] };
export type ArchiveData = {
  records: ArchiveRecord[];
  aliases?: Alias[];
  source: { title: string; url: string; capturedAt: string };
};

function categoryFor(item: CatalogItem) {
  if (item.category && categoryLabels[item.category]) return item.category;
  const path = item.path.join("/");
  if (path.includes("受限文档")) return "playwall";
  if (path.includes("99.模组")) return "missions";
  if (path.includes("100.可打印文档")) return "print";
  if (path.includes("3.GM")) return "gm";
  if (path.includes("0.规则")) return "rules";
  if (path.includes("1.游戏准备")) return "preparation";
  if (path.includes("0.可预测异常")) return "anomalies";
  if (path.includes("1.现实身份")) return "realities";
  if (path.includes("2.职能")) return "competencies";
  return "supplies";
}

export async function loadYuqueArchiveData(): Promise<ArchiveData> {
  const catalog = JSON.parse(
    await readFile(rootFile("sources/yuque-xiaoxia/catalog.json"), "utf8"),
  ) as { entryUrl: string; fetchedAt: string; docs: CatalogItem[] };
  const records: ArchiveRecord[] = [];
  for (const item of catalog.docs) {
    if (!/^YQ\.\d{3}$/.test(item.id)) throw new Error("Invalid Yuque archive ID.");
    let text: string;
    try {
      text = await readFile(rootFile(`sources/yuque-xiaoxia/documents/${item.id}.json`), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    const doc = JSON.parse(text) as Captured;
    if (
      doc.id !== item.id ||
      doc.url !== item.url ||
      doc.title !== item.title ||
      !doc.sha256 ||
      sha(doc.markdown) !== doc.sha256
    )
      throw new Error("Yuque archive source mismatch: " + item.id);
    const category = categoryFor(item);
    const code =
      item.code ??
      (category === "playwall" ? (item.title.trim().match(/^[A-Z]\d{1,2}$/)?.[0] ?? null) : null);
    const visibility =
      item.visibility ??
      (category === "playwall"
        ? "playwall"
        : ["gm", "missions", "print"].includes(category)
          ? "gm"
          : "public");
    records.push({
      id: item.id,
      title: item.title,
      category,
      categoryLabel: categoryLabels[category],
      path: item.path,
      source: "yuque",
      visibility,
      code,
      recommendedAfterFirstMission:
        item.recommendedAfterFirstMission ?? item.title.includes("建议进行过一次游戏后再阅读"),
      markdown: doc.markdown,
      headings: doc.headings ?? [],
      sourceInfo: {
        title: "小侠翻译的跑团规则 · 三角机构",
        url: item.url,
        capturedAt: doc.capturedAt,
        sha256: doc.sha256,
        sourceId: item.id,
      },
    });
  }
  return {
    records,
    source: {
      title: "小侠翻译的跑团规则 · 三角机构",
      url: catalog.entryUrl,
      capturedAt: catalog.fetchedAt,
    },
  };
}

export async function loadArchiveData(): Promise<ArchiveData> {
  const data = await loadYuqueArchiveData();
  const records = data.records;
  const index = JSON.parse(
    await readFile(rootFile("knowledge-base/data/source-index.json"), "utf8"),
  );
  const manifest = JSON.parse(
    await readFile(rootFile("knowledge-base/data/source-manifest.json"), "utf8"),
  );
  if (index.commit !== manifest.commit) throw new Error("Legacy archive source baseline mismatch.");
  for (const book of manifest.books) {
    const buffer = await readFile(rootFile(book.file));
    if (sha(buffer) !== book.sha256) throw new Error("Legacy archive hash mismatch: " + book.id);
    const lines = buffer
      .toString("utf8")
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/);
    for (const unit of index.units.filter((u: { book: string }) => u.book === book.id)) {
      const markdown = lines
        .slice(unit.line_start - 1, unit.line_end)
        .join("\n")
        .replace(/<!--[^]*?-->/g, "")
        .trim();
      const playwall =
        unit.book === "TA" &&
        unit.original_source.startsWith("07_playwalled_documents/") &&
        /^[A-Z]\d{1,2}$/.test(unit.code ?? "");
      records.push({
        id: unit.id,
        title: unit.title,
        category: "legacy",
        categoryLabel: categoryLabels.legacy,
        path: ["补充资料 · 旧译", book.name],
        source: "legacy",
        visibility: playwall ? "playwall" : "gm",
        code: unit.code ?? null,
        recommendedAfterFirstMission: unit.reading_gate === "after_first_mission",
        markdown,
        headings: (unit.headings ?? []).map((h: { title: string }) => h.title),
        sourceInfo: {
          title: "p33333333333333l · 中文 v22 旧译",
          url: unit.permalink,
          capturedAt: manifest.acquired_on,
          sha256: sha(markdown),
          sourceId: unit.id,
          sourceCommit: index.commit,
        },
      });
    }
  }
  let aliases: Alias[] = [];
  try {
    const terminology = JSON.parse(
      await readFile(rootFile("knowledge-base/data/terminology.json"), "utf8"),
    );
    const terms = Array.isArray(terminology) ? terminology : (terminology.terms ?? []);
    aliases = terms
      .map((term: any) => ({
        label: term.label ?? term.preferred ?? term.zh ?? term.new ?? "",
        aliases: [...(term.aliases ?? []), ...(term.old ? [term.old] : [])],
      }))
      .filter((term: Alias) => term.label);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return { records, aliases, source: data.source };
}

function splitSegments(markdown: string): Segment[] {
  let heading = "";
  const segments: Segment[] = [];
  for (const block of markdown.split(/\n\s*\n/)) {
    if (/^#{1,6}\s/.test(block.trim())) heading = plain(block.split("\n")[0]);
    const text = plain(block);
    if (!text) continue;
    // Keep bounded passages for fuzzy comparison and contextual excerpts.
    for (let start = 0; start < text.length; start += 400) {
      const part = text.slice(start, start + 500);
      segments.push({ heading, text: part, normalized: normalize(part) });
    }
  }
  return segments;
}
function editDistance(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    let min = i;
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(
        next[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      min = Math.min(min, next[j]);
    }
    if (min > max) return max + 1;
    previous = next;
  }
  return previous[b.length];
}
function typoMatch(needle: string, haystack: string) {
  if (needle.length < 3 || needle.length > 30) return false;
  const max = needle.length >= 8 ? 2 : 1;
  for (let size = Math.max(1, needle.length - max); size <= needle.length + max; size++)
    for (let start = 0; start + size <= haystack.length; start++)
      if (editDistance(needle, haystack.slice(start, start + size), max) <= max) return true;
  return false;
}
function excerpt(text: string, terms: string[]) {
  const term = terms.find((value) => text.toLowerCase().includes(value.toLowerCase()));
  const at = term ? text.toLowerCase().indexOf(term.toLowerCase()) : 0;
  const start = Math.max(0, at - 45);
  return (
    (start ? "…" : "") + text.slice(start, start + 180) + (text.length > start + 180 ? "…" : "")
  );
}

export async function registerArchives(
  app: FastifyInstance,
  access: {
    unlockedCodes: (user: AuthUser) => Promise<string[]>;
    /** Platform GMs, and holders of a Triangle Agency host grant in effect. */
    canReadGmMaterial: (user: AuthUser) => Promise<boolean>;
  },
  provided?: ArchiveData,
) {
  const data = provided ?? (await loadArchiveData());
  const indexed: Indexed[] = data.records.map((doc) => ({
    ...doc,
    titleKey: normalize(doc.title),
    titlePinyin: normalize(pinyin(doc.title, { toneType: "none" })),
    titleInitials: normalize(pinyin(doc.title, { pattern: "first", toneType: "none" })),
    bodyKey: normalize(plain(doc.markdown)),
    segments: splitSegments(doc.markdown),
  }));
  const byId = new Map(indexed.map((doc) => [doc.id, doc]));
  const yuqueCodes = new Set(
    indexed.filter((doc) => doc.source === "yuque" && doc.code).map((doc) => doc.code),
  );
  const querySchema = z
    .object({
      q: z.string().trim().max(100).default(""),
      category: z.string().max(40).default(""),
      offset: z.coerce.number().int().min(0).max(100000).default(0),
      limit: z.coerce.number().int().min(1).max(50).default(20),
    })
    .strip();
  // Platform GMs read everything. A temporary GM also reads the GM-only entries while the grant
  // is in effect; Playwall entries still follow their own card, like any employee's.
  async function visible(user: AuthUser) {
    if (manages(user)) return indexed;
    const [granted, gmMaterial] = await Promise.all([
      access.unlockedCodes(user).then((codes) => new Set(codes)),
      access.canReadGmMaterial(user),
    ]);
    return indexed.filter(
      (doc) =>
        (doc.source === "yuque" && doc.visibility === "public") ||
        (gmMaterial && doc.visibility === "gm") ||
        (doc.visibility === "playwall" &&
          !!doc.code &&
          granted.has(doc.code) &&
          (doc.source === "yuque" || !yuqueCodes.has(doc.code))),
    );
  }
  function preview(doc: Indexed, user: AuthUser) {
    return {
      id: doc.id,
      title: doc.title,
      category: doc.category,
      categoryLabel: doc.categoryLabel,
      path: doc.path,
      source: doc.source,
      visibility:
        doc.visibility === "public"
          ? "public"
          : manages(user) || doc.visibility === "gm"
            ? "gm"
            : "authorized",
      code: doc.code,
      recommendedAfterFirstMission: doc.recommendedAfterFirstMission,
    };
  }
  function search(docs: Indexed[], query: string) {
    if (!query)
      return docs.map((doc) => ({
        doc,
        score: 0,
        heading: "",
        text: doc.segments[0]?.text ?? "",
        terms: [] as string[],
      }));
    const original = normalize(query),
      terms = [...new Set([query, ...query.split(/\s+/).filter(Boolean)])];
    const alternatives = [original];
    for (const alias of data.aliases ?? []) {
      const values = [alias.label, ...alias.aliases];
      for (const term of values) {
        const key = normalize(term);
        if (key && original.includes(key))
          for (const replacement of values)
            alternatives.push(original.replace(key, normalize(replacement)));
      }
    }
    const tokens = [...new Intl.Segmenter("zh", { granularity: "word" }).segment(query)]
      .filter((part) => part.isWordLike)
      .map((part) => normalize(part.segment))
      .filter(Boolean);
    return docs
      .flatMap((doc) => {
        let score = 0;
        for (const needle of alternatives) {
          if (doc.titleKey === needle) score = Math.max(score, 120);
          else if (doc.titleKey.includes(needle)) score = Math.max(score, 100);
          else if (doc.bodyKey.includes(needle)) score = Math.max(score, 45);
          if (
            /^[a-z]+$/.test(needle) &&
            needle.length >= 2 &&
            (doc.titlePinyin.includes(needle) || doc.titleInitials.includes(needle))
          )
            score = Math.max(score, 80);
          if (!score && typoMatch(needle, doc.titleKey)) score = 55;
        }
        if (tokens.length > 1 && tokens.every((token) => doc.titleKey.includes(token)))
          score = Math.max(score, 90);
        else if (tokens.length > 1 && tokens.every((token) => doc.bodyKey.includes(token)))
          score = Math.max(score, 35);
        if (!score) return [];
        let best = doc.segments[0],
          bestScore = -1;
        for (const segment of doc.segments) {
          const found =
            alternatives.reduce(
              (sum, term) => sum + (segment.normalized.includes(term) ? 4 : 0),
              0,
            ) + tokens.reduce((sum, term) => sum + (segment.normalized.includes(term) ? 1 : 0), 0);
          if (found > bestScore) {
            best = segment;
            bestScore = found;
          }
        }
        const matches = [
          ...new Set([
            ...terms,
            ...(data.aliases ?? []).flatMap((alias) =>
              [alias.label, ...alias.aliases].some((term) => normalize(term) === original)
                ? [alias.label, ...alias.aliases]
                : [],
            ),
          ]),
        ].filter((term) => best?.text.includes(term) || doc.title.includes(term));
        return [
          { doc, score, heading: best?.heading ?? "", text: best?.text ?? "", terms: matches },
        ];
      })
      .sort(
        (a, b) =>
          b.score - a.score ||
          (a.doc.source === "yuque" ? 0 : 1) - (b.doc.source === "yuque" ? 0 : 1) ||
          a.doc.id.localeCompare(b.doc.id, "en", { numeric: true }),
      );
  }
  app.addHook("onSend", async (req, reply, payload) => {
    // Also at the old path, a deprecated alias.
    if (/^\/api\/v1(?:\/ta)?\/archives/.test(req.url))
      reply.header("Cache-Control", "private, no-store").header("Vary", "Authorization");
    return payload;
  });
  app.get("/api/v1/ta/archives", async (req) => {
    const query = querySchema.parse(req.query);
    const allowed = await visible(req.user);
    const matches = search(allowed, query.q);
    const categories = Object.entries(categoryLabels)
      .map(([id, label]) => ({
        id,
        label,
        count: matches.filter((item) => item.doc.category === id).length,
      }))
      .filter((category) => category.count > 0);
    const filtered = query.category
      ? matches.filter((item) => item.doc.category === query.category)
      : matches;
    return {
      data: {
        items: filtered.slice(query.offset, query.offset + query.limit).map((item) => ({
          ...preview(item.doc, req.user),
          ...(query.q ? { excerpt: excerpt(item.text, item.terms) } : {}),
        })),
        total: filtered.length,
        offset: query.offset,
        limit: query.limit,
        categories,
        source: data.source,
      },
    };
  });
  app.get("/api/v1/ta/archives/search", async (req) => {
    const query = querySchema
      .extend({ limit: z.coerce.number().int().min(1).max(20).default(20) })
      .parse(req.query);
    const allowed = await visible(req.user);
    let matches = search(allowed, query.q);
    if (query.category) matches = matches.filter((item) => item.doc.category === query.category);
    return {
      data: {
        items: matches.slice(0, query.limit).map((item) => ({
          ...preview(item.doc, req.user),
          heading: item.heading,
          excerpt: excerpt(item.text, item.terms),
          matchedTerms: item.terms,
        })),
        total: matches.length,
        query: query.q,
        limit: query.limit,
      },
    };
  });
  app.get("/api/v1/ta/archives/:id", async (req) => {
    const { id } = z
      .object({ id: z.string().regex(/^(?:YQ|TA|VAULT)\.\d+[a-z]?$/) })
      .parse(req.params);
    const doc = byId.get(id);
    if (!doc || !(await visible(req.user)).some((item) => item.id === id))
      throw new ApiError(404, "ARCHIVE_NOT_FOUND", "未找到档案，或当前账号没有阅读权限。");
    return {
      data: {
        ...preview(doc, req.user),
        markdown: doc.markdown,
        headings: doc.headings,
        sourceInfo: doc.sourceInfo,
      },
    };
  });
}

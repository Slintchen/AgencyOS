import { manages, branchOf } from "./branches.js";
import type { FastifyInstance } from "fastify";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { ApiError, type AuthUser, type ModuleStorage } from "../sdk/index.js";
import type { CharacterDoc } from "./domain.js";
import { loadYuqueArchiveData, type ArchiveSourceInfo } from "./archives.js";

type Track = "competency" | "reality" | "anomaly";
type Unit = {
  id: string;
  book: string;
  code: string | null;
  title: string;
  original_source: string;
  line_start: number;
  line_end: number;
  printed_pages: string | null;
};
type RuleDocument = {
  _id: string;
  title: string;
  sourceCommit: string | null;
  sourceInfo?: ArchiveSourceInfo;
  sections: { sourceId: string; printedPages: string | null; markdown: string }[];
};
const trackNames: Record<Track, string> = {
  competency: "公司职能",
  reality: "现实身份",
  anomaly: "异常共鸣",
};
const rootFile = (relative: string) =>
  fileURLToPath(new URL("../../../../" + relative, import.meta.url));
const codeSchema = z.string().regex(/^[A-Z]\d{1,2}$/);
export function peekPenalty(count: number) {
  const demerits = count >= 3 ? 2 ** (count - 3) : 0;
  if (!Number.isSafeInteger(demerits))
    throw new ApiError(
      409,
      "PENALTY_LIMIT",
      "偷看处分已超出系统可精确记录的数值范围，请联系总经理。",
    );
  const commendations = count === 2 ? -1 : 0;
  const message =
    count === 1
      ? "AgencyOS 谴责：您刚刚未经许可调阅了受限文档。请遵守阅读权限。"
      : count === 2
        ? "AgencyOS 警告：由于你的偷看行为，扣除 1 点嘉奖。禁止再次偷看，否则会有恐怖的事情发生。"
        : `由于你的偷看行为，经机构研究决定，对你进行 ${demerits} 次处分。`;
  return { count, commendations, demerits, message };
}

export async function createRuleDocuments(storage: ModuleStorage) {
  // Development sources stay on the server. Neither the index nor the complete book is a public asset.
  const [indexText, manifestText, rulesText, book] = await Promise.all([
    readFile(rootFile("knowledge-base/data/source-index.json"), "utf8"),
    readFile(rootFile("knowledge-base/data/source-manifest.json"), "utf8"),
    readFile(rootFile("knowledge-base/data/core-rules.json"), "utf8"),
    readFile(rootFile("sources/triangle-agency-zh/最终交付_v22/triangle_agency_zh.md")),
  ]);
  const index = JSON.parse(indexText) as { commit: string; units: Unit[] };
  const manifest = JSON.parse(manifestText);
  if (
    index.commit !== manifest.commit ||
    createHash("sha256").update(book).digest("hex") !==
      manifest.books.find((b: { id: string }) => b.id === "TA")?.sha256
  )
    throw new Error(
      "Rule document source baseline mismatch; validate the knowledge base before importing.",
    );
  const rules = JSON.parse(rulesText);
  const tracks: Record<Track, Record<string, string>> = {
    competency: rules.competency_track_code_positions,
    reality: rules.reality_track_code_positions,
    anomaly: rules.anomaly_track_code_positions,
  };
  const lines = book
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/);
  const imported = new Map<string, RuleDocument>();
  for (const u of index.units) {
    if (
      u.book !== "TA" ||
      !u.original_source.startsWith("07_playwalled_documents/") ||
      !u.code ||
      !codeSchema.safeParse(u.code).success
    )
      continue;
    const doc = imported.get(u.code) ?? {
      _id: u.code,
      title: u.title,
      sourceCommit: index.commit,
      sections: [],
    };
    // Slice only this source unit. A neighbouring document on the same printed page is never included.
    doc.sections.push({
      sourceId: u.id,
      printedPages: u.printed_pages,
      markdown: lines
        .slice(u.line_start - 1, u.line_end)
        .join("\n")
        .replace(/<!--[^]*?-->/g, "")
        .trim(),
    });
    imported.set(u.code, doc);
  }
  for (const code of ["A1", ...Object.values(tracks).flatMap((t) => Object.values(t))])
    if (!imported.has(code)) throw new Error("Missing track document " + code);
  const yuque = await loadYuqueArchiveData();
  for (const doc of yuque.records) {
    if (!doc.code || !imported.has(doc.code)) continue;
    imported.set(doc.code, {
      _id: doc.code,
      title: doc.title,
      sourceCommit: null,
      sourceInfo: doc.sourceInfo,
      sections: [{ sourceId: doc.id, printedPages: null, markdown: doc.markdown }],
    });
  }
  const collection = storage.collection<RuleDocument>("ruleDocuments");
  await collection.bulkWrite(
    [...imported.values()].map((doc) => ({
      replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true },
    })),
  );
  const valid = (codes: string[]) =>
    [...new Set(codes.filter((c) => imported.has(c)))].sort((a, b) =>
      a.localeCompare(b, "en", { numeric: true }),
    );
  function markedCodes(workLife: CharacterDoc["workLife"]) {
    return (Object.keys(tracks) as Track[]).flatMap((track) =>
      Object.entries(tracks[track])
        .filter(([position]) => workLife?.[track]?.[Number(position) - 1] === "marked")
        .map(([, code]) => code),
    );
  }
  function currentCodes(card: CharacterDoc) {
    return valid(["A1", ...(card.unlockedCodes ?? []), ...markedCodes(card.workLife)]);
  }
  function nextCodes(
    card: CharacterDoc,
    updates: { workLife?: unknown; unlockedCodes?: string[] },
  ) {
    if (updates.unlockedCodes?.some((code) => !imported.has(code)))
      throw new ApiError(400, "INVALID_DOCUMENT_CODE", "授权列表包含不存在的文档代码。");
    // Previously granted access persists. A GM can explicitly correct grants, but a currently marked code still grants access.
    return valid([
      "A1",
      ...(updates.unlockedCodes ?? currentCodes(card)),
      ...markedCodes((updates.workLife ?? card.workLife) as CharacterDoc["workLife"]),
    ]);
  }
  async function registerRoutes(
    app: FastifyInstance,
    ensureCard: (user: AuthUser) => Promise<CharacterDoc>,
    findCard: (user: AuthUser) => Promise<CharacterDoc | null>,
  ) {
    // A platform GM reads every document directly and is never charged for it. One who also
    // keeps an employee card has that card's access list, and peeking with it is punished like
    // any employee's; without a card there is nothing to peek with.
    const ownCard = async (user: AuthUser, gmMessage: string) => {
      const card = manages(user) ? await findCard(user) : await ensureCard(user);
      if (!card) throw new ApiError(403, "PLAYER_REQUIRED", gmMessage);
      return card;
    };
    app.addHook("onSend", async (req, reply, payload) => {
      // Also at the old paths, deprecated aliases.
      if (/^\/api\/v1(?:\/ta)?\/(?:documents|gm\/characters\/[^/]+\/documents)/.test(req.url))
        reply.header("Cache-Control", "private, no-store").header("Vary", "Authorization");
      return payload;
    });
    function accessView(card: CharacterDoc, gm: boolean) {
      const codes = currentCodes(card);
      const access = new Set(codes);
      const tracked = new Set(markedCodes(card.workLife));
      return {
        characterId: card._id,
        version: card.version,
        unlockedCodes: codes,
        documents: codes.map((code) => ({
          code,
          title: imported.get(code)!.title,
          access: code === "A1" ? "initial" : tracked.has(code) ? "track" : "privilege",
        })),
        peekableCodes: valid([...imported.keys()]),
        peekCount: card.peekCount ?? 0,
        nextPeek: (card.peekCount ?? 0) < 55 ? peekPenalty((card.peekCount ?? 0) + 1) : null,
        tracks: (Object.keys(tracks) as Track[]).map((track) => ({
          id: track,
          name: trackNames[track],
          milestones: Object.entries(tracks[track]).map(([position, code]) => ({
            position: Number(position),
            code,
            unlocked: access.has(code),
            ...(access.has(code) || gm ? { title: imported.get(code)!.title } : {}),
          })),
        })),
      };
    }
    app.get("/api/v1/ta/documents", async (req) => {
      return {
        data: accessView(await ownCard(req.user, "请从指定员工档案管理文档权限。"), false),
      };
    });
    app.get("/api/v1/ta/gm/characters/:id/documents", async (req) => {
      if (!manages(req.user)) throw new ApiError(403, "GM_REQUIRED", "需要总经理权限。");
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const card = await storage
        .collection<CharacterDoc>("characters")
        .findOne({ _id: id, branchId: branchOf(req.user) });
      if (!card) throw new ApiError(404, "CHARACTER_NOT_FOUND", "未找到特工档案。");
      return { data: accessView(card, true) };
    });
    app.get("/api/v1/ta/documents/:code", async (req) => {
      const { code } = z.object({ code: codeSchema }).parse(req.params);
      if (!manages(req.user) && !currentCodes(await ensureCard(req.user)).includes(code))
        throw new ApiError(
          403,
          "DOCUMENT_LOCKED",
          "该文档尚未解锁。请按成长轨道或由总经理核定的授权阅读。",
        );
      const doc = imported.has(code)
        ? await collection.findOne(
            { _id: code, sourceCommit: imported.get(code)!.sourceCommit },
            { projection: { _id: 0, title: 1, sourceCommit: 1, sourceInfo: 1, sections: 1 } },
          )
        : null;
      if (!doc) throw new ApiError(404, "DOCUMENT_NOT_FOUND", "未找到该文档。");
      return { data: { code, ...doc } };
    });
    app.post("/api/v1/ta/documents/:code/peek", async (req) => {
      await ownCard(req.user, "总经理可直接预览文档。");
      const { code } = z.object({ code: codeSchema }).parse(req.params);
      const { operationId, expectedCount } = z
        .object({ operationId: z.string().uuid(), expectedCount: z.number().int().min(0) })
        .strict()
        .parse(req.body);
      const doc = imported.has(code)
        ? await collection.findOne(
            { _id: code, sourceCommit: imported.get(code)!.sourceCommit },
            { projection: { _id: 0, title: 1, sourceCommit: 1, sourceInfo: 1, sections: 1 } },
          )
        : null;
      if (!doc) throw new ApiError(404, "DOCUMENT_NOT_FOUND", "未找到该文档。");
      for (let attempt = 0; attempt < 10; attempt++) {
        const card = await ensureCard(req.user);
        const previous = card.peekReads?.find((read) => read.id === operationId);
        if (previous) {
          if (previous.code !== code)
            throw new ApiError(409, "OPERATION_CONFLICT", "该操作编号已用于另一份文档。");
          return {
            data: { code, ...doc, accessMode: "peek", penalty: peekPenalty(previous.count) },
          };
        }
        if (currentCodes(card).includes(code))
          return { data: { code, ...doc, accessMode: "authorized" } };
        if ((card.peekCount ?? 0) !== expectedCount)
          throw new ApiError(409, "PEEK_COUNT_CHANGED", "档案状态已更新，请重试调阅。");
        const penalty = peekPenalty((card.peekCount ?? 0) + 1);
        if (!Number.isSafeInteger(card.demerits + penalty.demerits))
          throw new ApiError(
            409,
            "PENALTY_LIMIT",
            "累计处分已超出可精确记录的范围，请联系总经理。",
          );
        const saved = await storage.collection<CharacterDoc>("characters").updateOne(
          { _id: card._id, version: card.version },
          {
            $set: { peekCount: penalty.count, updatedAt: new Date() },
            $inc: {
              commendations: penalty.commendations,
              demerits: penalty.demerits,
              version: 1,
            },
            $push: {
              peekReads: {
                id: operationId,
                code,
                count: penalty.count,
                commendations: penalty.commendations,
                demerits: penalty.demerits,
                at: new Date(),
              },
            },
          },
        );
        if (saved.modifiedCount) return { data: { code, ...doc, accessMode: "peek", penalty } };
      }
      throw new ApiError(409, "VERSION_CONFLICT", "档案正在更新，请重试本次调阅。");
    });
  }
  return { nextCodes, registerRoutes, getUnlockedCodes: currentCodes };
}

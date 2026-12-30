// SPDX-License-Identifier: MIT
// 通用团: generic tabletop module with pixel RPG UI, reusable GM sheet templates,
// per-table custom sheet layouts, per-table default die, and Dice! slash commands.
import { randomInt, randomUUID } from "node:crypto";
import { diceSheet } from "./dice-sheet.ts";
import {
  ApiError,
  tacticalBinding,
  tacticalNumber,
  validateTacticalFormula,
  type TacticalBinding,
  type TacticalCard,
  arr,
  bool,
  channelBody,
  channelView,
  currentChannel,
  date,
  defineModule,
  detectImage,
  en,
  int,
  nullable,
  num,
  obj,
  ref,
  str,
} from "@agencyos/module-sdk";
import type {
  AuthUser,
  DiceRollDoc,
  GenericTable,
  GenericTableEntry,
  ModuleChat,
  ModuleSheets,
} from "@agencyos/module-sdk";

type DiceChat = {
  chat: ModuleChat;
  sheets: ModuleSheets;
  cards: (table: GenericTable) => Promise<TacticalCard[]>;
};

export const defaultSeats = 8;
/** The most tables the module looks up at once (`ctx.tables.involving` and `ctx.tables.find`). */
const tableLookup = 1000;
/** The most of a user's sheets the overview and the bookshelf look through, newest first. */
const sheetScan = 1000;
export const CUSTOM_TROUPE_CAPABILITY = "dice-chat.custom-troupe-v1";

const statLabels: Record<string, string> = { might: "力", wits: "智" };

export type AttrEntry = {
  key: string;
  label: string;
  value: number;
  isResource: boolean;
  see: "all" | "owner" | "hosts";
};

export type AttrMap = Map<string, AttrEntry>;

export type WidgetLike = {
  id: string;
  key: string;
  kind: string;
  label: string;
  see?: "all" | "owner" | "hosts";
  defaultValue?: unknown;
  min?: number | null;
};

export type CheckOutcome = {
  tier: "大成功" | "极难成功" | "困难成功" | "成功" | "失败" | "大失败";
  success: boolean;
};

export type ParsedCheckSpec = {
  cmd: "ra" | "rc" | "rb" | "rp";
  hidden: boolean;
  rounds: number;
  bonusPenalty?: { kind: "b" | "p"; count: number };
  difficulty: "normal" | "hard" | "extreme";
  label: string;
  target: number;
  reason: string;
  referencedKeys: string[];
};

export type SyntheticRollResult = {
  id: string;
  module: string;
  tableId: string;
  actorId: string;
  expression: string;
  terms: {
    sign: 1 | -1;
    count: number;
    sides: number;
    keep: { mode: "highest" | "lowest"; count: number } | null;
    faces: number[];
    kept: boolean[];
  }[];
  modifier: number;
  total: number;
  purpose: string;
  visibility: "table" | "hosts" | "private";
  scene: { id: string; name: string } | null;
  faction: string | null;
  createdAt: string;
  adjustments: [];
};

export function clampDefaultDie(raw: unknown, fallback = 100): number {
  const n = Math.trunc(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(1000, n));
}

export function extractNumericValue(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return Math.trunc(val);
  if (typeof val === "string" && val.trim() !== "") {
    const n = Number(val.trim());
    if (Number.isFinite(n)) return Math.trunc(n);
  }
  if (val && typeof val === "object" && !Array.isArray(val) && "current" in val) {
    const cur = Number((val as { current?: unknown }).current);
    if (Number.isFinite(cur)) return Math.trunc(cur);
  }
  return null;
}

export function canViewerSeeWidget(
  w: Pick<WidgetLike, "see">,
  access: { isOwner: boolean; host: boolean; secrets: boolean },
): boolean {
  if (w.see === "hosts") return access.host || access.secrets;
  if (w.see === "owner") return access.isOwner || access.host || access.secrets;
  return true;
}

/** Build a lookup map indexed by lowercase field key AND label from visibility-filtered widgets only. */
export function buildAttrMap(
  visibleWidgets: readonly WidgetLike[],
  visibleValues: Record<string, unknown>,
): AttrMap {
  const map: AttrMap = new Map();
  for (const w of visibleWidgets) {
    if (
      w.kind === "heading" ||
      w.kind === "divider" ||
      w.kind === "spacer" ||
      w.kind === "portrait" ||
      w.kind === "note" ||
      w.kind === "dice" ||
      w.kind === "list"
    ) {
      continue;
    }
    const raw = Object.hasOwn(visibleValues, w.key) ? visibleValues[w.key] : w.defaultValue;
    const num = extractNumericValue(raw);
    if (num === null) continue;
    const entry: AttrEntry = {
      key: w.key,
      label: w.label || w.key,
      value: num,
      isResource: w.kind === "resource",
      see: w.see === "hosts" || w.see === "owner" ? w.see : "all",
    };
    map.set(w.key.toLowerCase(), entry);
    if (w.label && w.label.trim()) {
      const lbl = w.label.trim().toLowerCase();
      if (!map.has(lbl)) map.set(lbl, entry);
      for (const token of lbl.split(/[\s/／()（）]+/).filter((t) => t.length >= 2)) {
        if (!map.has(token)) map.set(token, entry);
      }
    }
  }
  return map;
}

function maskBracesWithPlaceholders(
  input: string,
  attrMap: AttrMap,
  referencedKeys: Set<string>,
): { masked: string; slots: string[] } {
  const slots: string[] = [];
  const masked = input.replace(/\{([^{}]+)\}/g, (_m, rawName: string) => {
    const entry = attrMap.get(rawName.trim().toLowerCase());
    if (entry) referencedKeys.add(entry.key);
    const idx = slots.length;
    slots.push(String(entry ? entry.value : 0));
    return `\uE000${idx}\uE001`;
  });
  return { masked, slots };
}

function restoreBracePlaceholders(masked: string, slots: readonly string[]): string {
  if (!slots.length) return masked;
  return masked.replace(/\uE000(\d+)\uE001/g, (_m, idxStr: string) => slots[Number(idxStr)] ?? "0");
}

export function evalArithmetic(
  expr: string,
  attrMap: AttrMap,
  referencedKeys?: Set<string>,
  numericLiterals?: readonly number[],
): number | null {
  const refs = referencedKeys ?? new Set<string>();
  const trimmed = expr.trim();
  if (!trimmed) return null;
  // Mask `{field}` references before matching bare attribute keys so expanded values inside
  // dynamic dice notation (e.g. `1d{d6}` -> `1d10`) can never be re-matched as a bare field name.
  const { masked, slots } = maskBracesWithPlaceholders(trimmed, attrMap, refs);
  let resolved = masked;

  const keys = Array.from(attrMap.keys()).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    // Purely numeric keys (e.g. a field named `"2"`) must only resolve via `{2}`, never hijack numeric literals.
    if (!k || /^\d+$/.test(k)) continue;
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(
      `(?<![a-zA-Z0-9_\\u4e00-\\u9fa5\\uE000\\uE001\\uE002\\uE003])${escaped}(?![a-zA-Z0-9_\\u4e00-\\u9fa5\\uE000\\uE001\\uE002\\uE003])`,
      "gi",
    );
    const entry = attrMap.get(k)!;
    resolved = resolved.replace(re, () => {
      refs.add(entry.key);
      return String(entry.value);
    });
  }
  resolved = restoreBracePlaceholders(resolved, slots);
  if (numericLiterals?.length) {
    resolved = resolved.replace(/\uE002(\d+)\uE003/g, (_m, idxStr: string) => {
      const val = numericLiterals[Number(idxStr)];
      return val !== undefined ? `(${val})` : "0";
    });
  }

  const compact = resolved.replace(/\s+/g, "");
  if (!/^[0-9+\-*/().]+$/.test(compact)) return null;

  let pos = 0;
  function peek() {
    return compact[pos] ?? "";
  }
  function parseExpr(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (peek() === "+" || peek() === "-") {
      const op = compact[pos++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }
  function parseTerm(): number | null {
    let left = parseFactor();
    if (left === null) return null;
    while (peek() === "*" || peek() === "/") {
      const op = compact[pos++];
      const right = parseFactor();
      if (right === null) return null;
      if (op === "/") {
        if (right === 0) return null;
        left = Math.floor(left / right);
      } else {
        left = left * right;
      }
    }
    return left;
  }
  function parseFactor(): number | null {
    if (peek() === "+") {
      pos++;
      return parseFactor();
    }
    if (peek() === "-") {
      pos++;
      const v = parseFactor();
      return v === null ? null : -v;
    }
    if (peek() === "(") {
      pos++;
      const v = parseExpr();
      if (v === null || peek() !== ")") return null;
      pos++;
      return v;
    }
    const start = pos;
    while (pos < compact.length && /[0-9.]/.test(compact[pos])) pos++;
    if (pos === start) return null;
    const n = Number(compact.slice(start, pos));
    return Number.isFinite(n) ? n : null;
  }

  const out = parseExpr();
  if (out === null || pos !== compact.length || !Number.isFinite(out)) return null;
  return Math.trunc(out);
}

/**
 * Normalize a Dice! roll expression into platform-compatible `XdN[khK|klK][+-M]` format.
 * Exact `Xd1` (1-sided die, NOT `d10`/`d12`/`d100`) is folded into constant kept count because
 * the platform dice engine enforces minSides = 2.
 */
export function normalizeDiceExpr(
  raw: string,
  defaultDie: number,
  attrMap: AttrMap,
): {
  expression: string;
  constantTotal: number | null;
  displayExpr: string;
  referencedKeys: string[];
} {
  const refs = new Set<string>();
  const trimmed = raw.trim();
  const { masked, slots } = maskBracesWithPlaceholders(trimmed, attrMap, refs);
  let s = masked || `1d${defaultDie}`;

  const keys = Array.from(attrMap.keys()).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    if (!k || /^[dkhlpq]+$/i.test(k) || /^\d+$/.test(k)) continue;
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(
      `(?<![a-zA-Z0-9_\\u4e00-\\u9fa5\\uE000\\uE001\\uE002\\uE003])${escaped}(?![a-zA-Z0-9_\\u4e00-\\u9fa5\\uE000\\uE001\\uE002\\uE003])`,
      "gi",
    );
    const entry = attrMap.get(k)!;
    s = s.replace(re, () => {
      refs.add(entry.key);
      return String(entry.value);
    });
  }
  s = restoreBracePlaceholders(s, slots);

  s = s.replace(/\s+/g, "").toLowerCase();
  s = s.replace(/d(?![0-9])/g, `d${defaultDie}`);
  s = s.replace(/(\d*d\d+)k(\d+)/g, "$1kh$2");
  s = s.replace(/(\d*d\d+)q(\d+)/g, "$1kl$2");
  s = s.replace(/(^|[+-])d(\d+)/g, "$11d$2");
  s = s.replace(/\+-/g, "-").replace(/--/g, "+").replace(/\+\+/g, "+");

  const displayExpr = s;

  // Match ONLY exact 1-sided dice (`d1` NOT followed by another digit like `d10`, `d12`, `d100`).
  const folded = s.replace(
    /(\d+)d1(?![0-9])(?:(?:kh|kl)(\d+))?/g,
    (_m, cStr: string, kStr?: string) => {
      const count = Math.max(1, Math.min(100, Number(cStr)));
      const kept = kStr ? Math.max(1, Math.min(count, Number(kStr))) : count;
      return String(kept);
    },
  );

  if (!folded.includes("d")) {
    const val = evalArithmetic(folded, new Map());
    if (val !== null) {
      return {
        expression: folded,
        constantTotal: val,
        displayExpr,
        referencedKeys: Array.from(refs),
      };
    }
  }

  return {
    expression: folded,
    constantTotal: null,
    displayExpr,
    referencedKeys: Array.from(refs),
  };
}

export function judgeCheck(rollVal: number, target: number, defaultDie: number): CheckOutcome {
  if (defaultDie === 1) {
    return rollVal <= target ? { tier: "成功", success: true } : { tier: "失败", success: false };
  }
  if (defaultDie === 100) {
    if (rollVal === 1) return { tier: "大成功", success: true };
    if ((target < 50 && rollVal >= 96) || rollVal === 100) {
      return { tier: "大失败", success: false };
    }
    if (rollVal <= Math.floor(target / 5) && target >= 5) {
      return { tier: "极难成功", success: true };
    }
    if (rollVal <= Math.floor(target / 2) && target >= 2) {
      return { tier: "困难成功", success: true };
    }
    if (rollVal <= target) return { tier: "成功", success: true };
    return { tier: "失败", success: false };
  }
  if (rollVal === 1 && target >= 1) return { tier: "大成功", success: true };
  if (rollVal === defaultDie && target < defaultDie) return { tier: "大失败", success: false };
  if (rollVal <= target) return { tier: "成功", success: true };
  return { tier: "失败", success: false };
}

export function parseCheckExpression(
  rawInput: string,
  attrMap: AttrMap,
  fallbackLabel = "检定",
): ParsedCheckSpec | null {
  const trimmed = rawInput.trim().replace(/^[/／.。]/, "");
  const headMatch = /^(rah|rch|ra|rc|rbh|rph|rb|rp)(\d+)?(?:\s+(.*))?$/i.exec(trimmed);
  if (!headMatch) return null;

  const rawCmd = headMatch[1].toLowerCase();
  const cmdCount = headMatch[2] ? Math.max(1, Math.min(5, Number(headMatch[2]))) : 1;
  let rest = (headMatch[3] ?? "").trim();

  const hidden = rawCmd.endsWith("h");
  const baseCmd = (hidden ? rawCmd.slice(0, -1) : rawCmd) as "ra" | "rc" | "rb" | "rp";

  let rounds = 1;
  let bonusPenalty: { kind: "b" | "p"; count: number } | undefined =
    baseCmd === "rb"
      ? { kind: "b", count: cmdCount }
      : baseCmd === "rp"
        ? { kind: "p", count: cmdCount }
        : undefined;

  const roundMatch = /^(\d+)#\s*(.*)$/.exec(rest);
  if (roundMatch) {
    rounds = Math.max(1, Math.min(10, Number(roundMatch[1])));
    rest = roundMatch[2].trim();
  }

  if (!bonusPenalty) {
    const bpMatch = /^(?:([bp])(\d*)|(\d+)([bp]))\s+(.*)$/i.exec(rest);
    if (bpMatch) {
      const kind = (bpMatch[1] || bpMatch[4]).toLowerCase() as "b" | "p";
      const count = Math.max(1, Math.min(5, Number(bpMatch[2] || bpMatch[3] || "1")));
      bonusPenalty = { kind, count };
      rest = bpMatch[5].trim();
    }
  }

  let difficulty: "normal" | "hard" | "extreme" = "normal";
  if (rest.startsWith("困难")) {
    difficulty = "hard";
    rest = rest.slice(2).trim();
  } else if (rest.startsWith("极难")) {
    difficulty = "extreme";
    rest = rest.slice(2).trim();
  }

  const tokens = rest ? rest.split(/\s+/) : [];
  let label = fallbackLabel;
  let target: number | null = null;
  let reason = "";
  const referencedKeys = new Set<string>();

  if (tokens.length === 0) return null;

  const firstVal = evalArithmetic(tokens[0], attrMap, referencedKeys);
  if (firstVal !== null) {
    const braceMatch = /^\{([^{}]+)\}/.exec(tokens[0]);
    if (braceMatch) {
      const entry = attrMap.get(braceMatch[1].trim().toLowerCase());
      label = entry ? entry.label : braceMatch[1].trim();
    } else if (!/^[0-9+\-*/().]+$/.test(tokens[0])) {
      const entry = attrMap.get(tokens[0].toLowerCase());
      label = entry ? entry.label : tokens[0];
    } else if (tokens.length >= 2) {
      label = tokens.slice(1).join(" ");
    }
    target = firstVal;
    if (tokens.length >= 2 && label !== tokens.slice(1).join(" ")) {
      reason = tokens.slice(1).join(" ");
    }
  } else if (tokens.length >= 2) {
    const secondVal = evalArithmetic(tokens[1], attrMap, referencedKeys);
    if (secondVal !== null) {
      label = tokens[0];
      target = secondVal;
      reason = tokens.slice(2).join(" ");
    }
  }

  if (target === null) {
    return {
      cmd: baseCmd,
      hidden,
      rounds,
      bonusPenalty,
      difficulty,
      label: tokens[0],
      target: Number.NaN,
      reason: tokens.slice(1).join(" "),
      referencedKeys: Array.from(referencedKeys),
    };
  }

  if (difficulty === "hard") target = Math.floor(target / 2);
  if (difficulty === "extreme") target = Math.floor(target / 5);

  return {
    cmd: baseCmd,
    hidden,
    rounds,
    bonusPenalty,
    difficulty,
    label:
      difficulty === "hard" ? `困难${label}` : difficulty === "extreme" ? `极难${label}` : label,
    target,
    reason,
    referencedKeys: Array.from(referencedKeys),
  };
}

export function applyD100BonusPenalty(
  baseRoll: number,
  kind: "b" | "p",
  count: number,
): { finalRoll: number; extraTens: number[]; candidates: number[] } {
  const ones = baseRoll % 10;
  const baseTens = baseRoll === 100 ? 0 : Math.floor(baseRoll / 10);
  const extraTens = Array.from({ length: count }, () => randomInt(0, 10));
  const allTens = [baseTens, ...extraTens];
  const candidates = allTens.map((t) => (t === 0 && ones === 0 ? 100 : t * 10 + ones));
  const finalRoll = kind === "b" ? Math.min(...candidates) : Math.max(...candidates);
  return { finalRoll, extraTens, candidates };
}

export const DICE_HELP_TEXT = [
  "【通用团 · 溯洄风格掷骰指令（/ 开头）】",
  "• /r [骰式] [原因]：普通掷骰（如 /r、/r 2d6+3、/r 3d6k2、/r 3#1d6、/r {str}+1d6）",
  "• /rh [骰式] [原因]：暗骰（仅本人与主持人可见点数）",
  "• /ra [属性/目标值] [原因]：按本桌默认骰面判定（亦支持 /rc、/rah 暗判定、/ra 3#力量、/ra 困难侦查、/ra b1 力量）",
  "• /rb[N] / /rp[N] [属性/目标值]：带 N 个奖励骰 / 惩罚骰判定（如 /rb 60、/rp2 射击）",
  "• /sc <成功损失>/<失败损失> [当前SAN]：理智检定并自动扣减卡面 SAN",
  "• /st show | /st 力量:65 hp-3：查看或快速修改本桌角色卡属性",
  "• /set [1-1000]：查看或修改本桌默认骰面（主持人可用）",
].join("\n");

type WidgetKind =
  | "heading"
  | "divider"
  | "spacer"
  | "portrait"
  | "text"
  | "textarea"
  | "number"
  | "resource"
  | "select"
  | "checkbox"
  | "dots"
  | "list"
  | "dice"
  | "note";

type SheetStyle = "paper" | "cards";
export type BackgroundMode = "stretch" | "cover" | "tile";

export const MAX_BACKGROUND_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB raw image size
const MAX_BACKGROUND_DATA_URI_LEN = Math.ceil(MAX_BACKGROUND_IMAGE_BYTES / 3) * 4 + 64;
const MAX_BACKGROUND_URL_LEN = 2048;
const TEMPLATE_WRITE_BODY_LIMIT = 8 * 1024 * 1024; // 8 MB JSON cap for 5 MB base64 image + widgets
const DATA_URI_IMAGE_RE =
  /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/i;
const PNG_IEND_BYTES = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44]);
const JPEG_EOI_BYTES = Buffer.from([0xff, 0xd9]);

function hasValidImageStructure(buf: Buffer, mime: string): boolean {
  if (mime === "image/png") {
    if (buf.length < 33) return false;
    if (buf.readUInt32BE(8) !== 13 || buf.toString("ascii", 12, 16) !== "IHDR") return false;
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width < 1 || width > 20_000 || height < 1 || height > 20_000) return false;
    const iend = buf.lastIndexOf(PNG_IEND_BYTES);
    if (iend < 25) return false;
    // IEND chunk is 12 bytes (4 len + 4 "IEND" + 4 CRC); reject large appended polyglot payloads.
    return buf.length - (iend + 12) <= 64;
  }
  if (mime === "image/jpeg") {
    if (buf.length < 16) return false;
    if (buf[3] < 0xc0 || buf[3] > 0xfe) return false;
    const eoi = buf.lastIndexOf(JPEG_EOI_BYTES);
    return eoi >= 4 && buf.length - (eoi + 2) <= 64;
  }
  if (mime === "image/webp") {
    if (buf.length < 20) return false;
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk !== "VP8 " && chunk !== "VP8L" && chunk !== "VP8X") return false;
    const riffSize = buf.readUInt32LE(4);
    const declaredTotal = riffSize + 8;
    return riffSize >= 12 && declaredTotal <= buf.length + 1 && buf.length - declaredTotal <= 64;
  }
  if (mime === "image/gif") {
    if (buf.length < 14) return false;
    const width = buf.readUInt16LE(6);
    const height = buf.readUInt16LE(8);
    if (width < 1 || height < 1) return false;
    let end = buf.length - 1;
    let zeros = 0;
    while (end > 12 && buf[end] === 0 && zeros < 16) {
      end--;
      zeros++;
    }
    return buf[end] === 0x3b;
  }
  return false;
}

/**
 * Strictly validate an uploaded background image buffer on the backend:
 * 1) Enforces 1..5 MB binary size limit.
 * 2) Detects actual file type from binary magic bytes via SDK `detectImage` (ignoring filenames/extensions).
 * 3) Verifies declared MIME matches detected magic bytes and rejects fake headers or appended polyglots.
 */
export function validateBackgroundImageBinary(buf: Buffer, declaredMime?: string): string {
  if (buf.length === 0) {
    throw new ApiError(400, "INVALID_TEMPLATE", "背景图文件内容为空。");
  }
  if (buf.length > MAX_BACKGROUND_IMAGE_BYTES) {
    throw new ApiError(400, "INVALID_TEMPLATE", "背景图文件大小不能超过 5 MB。");
  }
  const detected = detectImage(buf);
  if (!detected) {
    throw new ApiError(
      400,
      "INVALID_TEMPLATE",
      "背景图文件类型不受支持或文件头校验失败：仅允许真实 PNG / JPG / WebP / GIF 图片，禁止上传可执行文件或脚本。",
    );
  }
  if (declaredMime) {
    const normalizedDeclared =
      declaredMime.toLowerCase() === "image/jpg" ? "image/jpeg" : declaredMime.toLowerCase();
    if (normalizedDeclared !== detected) {
      throw new ApiError(
        400,
        "INVALID_TEMPLATE",
        "背景图声明类型与实际文件内容不符，请上传真实图片文件。",
      );
    }
  }
  if (!hasValidImageStructure(buf, detected)) {
    throw new ApiError(
      400,
      "INVALID_TEMPLATE",
      "背景图文件结构损坏或包含异常附加数据，请重新导出正规 PNG / JPG / WebP / GIF 图片后再上传。",
    );
  }
  return detected;
}

function sanitizeBackgroundImage(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new ApiError(400, "INVALID_TEMPLATE", "背景图格式无效。");
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^https?:\/\//i.test(trimmed)) {
    if (trimmed.length > MAX_BACKGROUND_URL_LEN || /[\s\u0000-\u001f]/.test(trimmed)) {
      throw new ApiError(400, "INVALID_TEMPLATE", "背景图链接格式无效或过长。");
    }
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new ApiError(400, "INVALID_TEMPLATE", "背景图链接格式无效。");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new ApiError(400, "INVALID_TEMPLATE", "背景图链接仅支持 http(s) 协议。");
    }
    return trimmed;
  }

  if (/^data:/i.test(trimmed)) {
    if (trimmed.length > MAX_BACKGROUND_DATA_URI_LEN) {
      throw new ApiError(400, "INVALID_TEMPLATE", "背景图文件大小不能超过 5 MB。");
    }
    const match = DATA_URI_IMAGE_RE.exec(trimmed);
    if (!match) {
      throw new ApiError(
        400,
        "INVALID_TEMPLATE",
        "背景图仅支持上传真实 PNG / JPG / WebP / GIF 图片或 http(s) 图片链接，禁止上传可执行文件、SVG 或脚本。",
      );
    }
    const [, declaredMime, b64] = match;
    if (b64.length % 4 !== 0) {
      throw new ApiError(400, "INVALID_TEMPLATE", "背景图编码损坏，请重新上传。");
    }
    const buf = Buffer.from(b64, "base64");
    const canonicalMime = validateBackgroundImageBinary(buf, declaredMime);
    return `data:${canonicalMime};base64,${b64}`;
  }

  throw new ApiError(
    400,
    "INVALID_TEMPLATE",
    "背景图仅支持 http(s) 图片链接或上传的 PNG / JPG / WebP / GIF 图片。",
  );
}

function sanitizeBackgroundMode(raw: unknown): BackgroundMode {
  if (raw === "stretch" || raw === "tile" || raw === "cover") return raw;
  return "cover";
}

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

function sanitizeWidgetBgColor(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new ApiError(400, "INVALID_TEMPLATE", "控件背景颜色格式无效，请使用 #RRGGBB。");
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!HEX_COLOR_RE.test(trimmed)) {
    throw new ApiError(400, "INVALID_TEMPLATE", "控件背景颜色格式无效，请使用 #RRGGBB。");
  }
  return trimmed.toLowerCase();
}

function sanitizeWidgetOpacity(raw: unknown): number {
  if (raw === undefined || raw === null || raw === "") return 100;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 100) {
    throw new ApiError(400, "INVALID_TEMPLATE", "控件透明度须为 0 至 100 的数值。");
  }
  return Math.round(raw);
}

function readStoredWidgetBgColor(raw: unknown): string | null {
  return typeof raw === "string" && HEX_COLOR_RE.test(raw.trim()) ? raw.trim().toLowerCase() : null;
}

function readStoredWidgetOpacity(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 100;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

type CustomWidget = {
  id: string;
  key: string;
  kind: WidgetKind;
  label: string;
  span: number;
  x?: number;
  y?: number;
  h?: number;
  framed?: boolean;
  rowSpan?: number;
  height?: number;
  imageFit?: "contain" | "cover";
  hint?: string;
  see?: "all" | "owner" | "hosts";
  edit?: "owner" | "host" | "both";
  min?: number | null;
  max?: number | null;
  defaultValue?: unknown;
  color?: "red" | "blue" | "green" | "gold" | "purple";
  options?: string[];
  columns?: string[];
  tactical?: TacticalBinding;
  expression?: string;
  noteText?: string;
};

type TemplateDoc = {
  _id: string;
  name: string;
  description: string;
  sheetStyle?: SheetStyle;
  backgroundImage?: string | null;
  backgroundMode?: BackgroundMode;
  widgetBgColor?: string | null;
  widgetOpacity?: number;
  widgets: CustomWidget[];
  builtin?: boolean;
  createdBy: string;
  createdByName: string;
  createdAt: Date;
  updatedAt: Date;
};

export const BUILTIN_EXAMPLE_TEMPLATE_ID = "builtin-example-sheet";
const BUILTIN_TEMPLATE_TIME = new Date("2026-12-10T00:00:00.000Z");

const BUILTIN_TEMPLATES: readonly TemplateDoc[] = [
  {
    _id: BUILTIN_EXAMPLE_TEMPLATE_ID,
    name: "角色卡示例",
    description:
      "系统内置示例样板：包含基础信息、单立绘、四维属性、生命/魔力资源条、角色背景与随身物品表；可直接载入使用或另存为新样板。",
    sheetStyle: "paper",
    builtin: true,
    createdBy: "system",
    createdByName: "系统内置",
    createdAt: BUILTIN_TEMPLATE_TIME,
    updatedAt: BUILTIN_TEMPLATE_TIME,
    widgets: [
      {
        id: "builtin_heading_info",
        key: "基础信息标题",
        kind: "heading",
        label: "基础信息",
        span: 12,
        x: 1,
        y: 1,
        h: 3,
        see: "all",
        edit: "owner",
        min: null,
        max: null,
        color: "red",
      },
      {
        id: "builtin_divider_top",
        key: "分割线",
        kind: "divider",
        label: "分割线",
        span: 12,
        x: 1,
        y: 4,
        h: 2,
        see: "all",
        edit: "owner",
        min: null,
        max: null,
        color: "red",
      },
      {
        id: "builtin_name",
        key: "名称",
        kind: "text",
        label: "名称",
        span: 6,
        x: 1,
        y: 6,
        h: 5,
        hint: "",
        see: "all",
        edit: "owner",
        min: null,
        max: null,
        defaultValue: "",
        color: "red",
      },
      {
        id: "builtin_portrait",
        key: "角色立绘",
        kind: "portrait",
        label: "角色立绘",
        span: 6,
        x: 7,
        y: 6,
        h: 35,
        imageFit: "contain",
        hint: "支持上传本地图片或粘贴图片链接",
        see: "all",
        edit: "both",
        min: null,
        max: null,
        defaultValue: "",
        color: "red",
      },
      {
        id: "builtin_job",
        key: "职业",
        kind: "text",
        label: "职业 / 称号",
        span: 6,
        x: 1,
        y: 11,
        h: 5,
        hint: "",
        see: "all",
        edit: "owner",
        min: null,
        max: null,
        defaultValue: "",
        color: "red",
      },
      {
        id: "builtin_str",
        key: "力量",
        kind: "number",
        label: "力量",
        span: 3,
        x: 1,
        y: 17,
        h: 5,
        see: "all",
        edit: "both",
        min: 0,
        max: 100,
        defaultValue: 10,
        color: "red",
      },
      {
        id: "builtin_int",
        key: "智力",
        kind: "number",
        label: "智力",
        span: 3,
        x: 4,
        y: 17,
        h: 5,
        see: "all",
        edit: "both",
        min: 0,
        max: 100,
        defaultValue: 10,
        color: "red",
      },
      {
        id: "builtin_def",
        key: "防御",
        kind: "number",
        label: "防御",
        span: 3,
        x: 1,
        y: 22,
        h: 5,
        see: "all",
        edit: "both",
        min: 0,
        max: 100,
        defaultValue: 10,
        color: "red",
      },
      {
        id: "builtin_spd",
        key: "速度",
        kind: "number",
        label: "速度",
        span: 3,
        x: 4,
        y: 22,
        h: 5,
        see: "all",
        edit: "both",
        min: 0,
        max: 100,
        defaultValue: 10,
        color: "red",
      },
      {
        id: "builtin_hp",
        key: "生命值",
        kind: "resource",
        label: "生命值 HP",
        span: 6,
        x: 1,
        y: 27,
        h: 7,
        see: "all",
        edit: "both",
        min: 0,
        max: 99,
        defaultValue: { current: 10, max: 10 },
        color: "red",
      },
      {
        id: "builtin_mp",
        key: "魔力值",
        kind: "resource",
        label: "魔力值 MP",
        span: 6,
        x: 1,
        y: 34,
        h: 7,
        see: "all",
        edit: "both",
        min: 0,
        max: 99,
        defaultValue: { current: 10, max: 10 },
        color: "blue",
      },
      {
        id: "builtin_bg",
        key: "角色背景",
        kind: "textarea",
        label: "角色背景",
        span: 12,
        x: 1,
        y: 41,
        h: 9,
        hint: "",
        see: "owner",
        edit: "owner",
        min: null,
        max: null,
        defaultValue: "",
        color: "red",
      },
      {
        id: "builtin_backpack",
        key: "随身物品",
        kind: "list",
        label: "随身物品 / 技能",
        span: 12,
        x: 1,
        y: 50,
        h: 11,
        see: "all",
        edit: "both",
        min: null,
        max: null,
        defaultValue: [],
        color: "red",
        columns: ["名称", "数量", "说明"],
      },
    ],
  },
];

const BUILTIN_TEMPLATE_IDS = new Set(BUILTIN_TEMPLATES.map((t) => t._id));

type TableTemplateDoc = {
  _id: string; // tableId
  sourceTemplateId?: string | null;
  name: string;
  description: string;
  sheetStyle?: SheetStyle;
  backgroundImage?: string | null;
  backgroundMode?: BackgroundMode;
  widgetBgColor?: string | null;
  widgetOpacity?: number;
  widgets: CustomWidget[];
  version?: number;
  updatedBy: string;
  updatedAt: Date;
};

type CustomSheetDoc = {
  _id: string; // `${tableId}:${ownerId}`
  tableId: string;
  ownerId: string;
  ownerName: string;
  characterName: string;
  values: Record<string, unknown>;
  version?: number;
  updatedAt: Date;
  /** Drafted dice rolls committed with a /st update, settled asynchronously via SDK dice.settleCommitted/recover. */
  _pendingDice?: DiceRollDoc[];
};

/**
 * The outcome of one check the module judged (`judgeCheck`), under the id of its roll. The module
 * counts its roller's criticals from these (`GET /dice-chat/overview`): the platform records rolls
 * but never reads what they mean.
 */
type CheckOutcomeDoc = {
  _id: string; // the roll's id
  tableId: string;
  actorId: string;
  tier: CheckOutcome["tier"];
  success: boolean;
  createdAt: Date;
};

type TableSettingsDoc = {
  _id: string; // tableId
  defaultDie: number; // 1..1000
  version?: number;
  updatedBy: string;
  updatedAt: Date;
};

const VALID_KINDS = new Set<WidgetKind>([
  "heading",
  "divider",
  "spacer",
  "portrait",
  "text",
  "textarea",
  "number",
  "resource",
  "select",
  "checkbox",
  "dots",
  "list",
  "dice",
  "note",
]);

function sanitizeWidgets(raw: unknown): CustomWidget[] {
  if (!Array.isArray(raw)) throw new ApiError(400, "INVALID_TEMPLATE", "组件列表必须是数组。");
  if (raw.length > 80) throw new ApiError(400, "INVALID_TEMPLATE", "单张样板最多包含 80 个组件。");
  const out: CustomWidget[] = [];
  const usedIds = new Set<string>();
  const usedKeys = new Set<string>();
  let portraitCount = 0;
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new ApiError(400, "INVALID_TEMPLATE", `第 ${i + 1} 个组件格式无效。`);
    }
    const r = item as Record<string, unknown>;
    const kind = r.kind as WidgetKind;
    if (!VALID_KINDS.has(kind)) {
      throw new ApiError(400, "INVALID_TEMPLATE", `不支持的组件类型：${String(r.kind)}`);
    }
    if (kind === "portrait") {
      portraitCount += 1;
      if (portraitCount > 1) {
        throw new ApiError(400, "INVALID_TEMPLATE", "每张角色卡样板最多只能包含 1 个立绘组件。");
      }
    }
    const id =
      typeof r.id === "string" && r.id.trim() && !usedIds.has(r.id.trim())
        ? r.id.trim().slice(0, 64)
        : `w_${i + 1}_${randomUUID().slice(0, 6)}`;
    usedIds.add(id);
    let key =
      typeof r.key === "string" && r.key.trim()
        ? r.key
            .trim()
            .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, "_")
            .slice(0, 48)
        : `field_${i + 1}`;
    while (usedKeys.has(key)) key = `${key}_${i + 1}`;
    usedKeys.add(key);

    const spanRaw = Math.trunc(Number(r.span ?? 6));
    const span = Number.isFinite(spanRaw) ? Math.max(1, Math.min(12, spanRaw)) : 6;
    const xRaw = r.x === undefined || r.x === null ? undefined : Math.trunc(Number(r.x));
    const yRaw = r.y === undefined || r.y === null ? undefined : Math.trunc(Number(r.y));
    const hRaw = r.h === undefined || r.h === null ? undefined : Math.trunc(Number(r.h));
    const x =
      xRaw !== undefined && Number.isFinite(xRaw) && xRaw >= 1
        ? Math.min(Math.max(1, xRaw), Math.max(1, 13 - span))
        : undefined;
    const y =
      yRaw !== undefined && Number.isFinite(yRaw) && yRaw >= 1 ? Math.min(400, yRaw) : undefined;
    const h =
      hRaw !== undefined && Number.isFinite(hRaw) && hRaw >= 2 ? Math.min(80, hRaw) : undefined;
    const rowSpanRaw =
      r.rowSpan === undefined || r.rowSpan === null ? undefined : Math.trunc(Number(r.rowSpan));
    const rowSpan =
      rowSpanRaw !== undefined && Number.isFinite(rowSpanRaw) && rowSpanRaw >= 1
        ? Math.min(6, rowSpanRaw)
        : undefined;
    const heightRaw =
      r.height === undefined || r.height === null ? undefined : Math.trunc(Number(r.height));
    const height =
      heightRaw !== undefined && Number.isFinite(heightRaw)
        ? kind === "spacer"
          ? Math.max(16, Math.min(320, heightRaw))
          : Math.max(80, Math.min(720, heightRaw))
        : undefined;
    const imageFit =
      r.imageFit === "cover" ? "cover" : r.imageFit === "contain" ? "contain" : undefined;
    const framed = typeof r.framed === "boolean" ? r.framed : undefined;
    const label = typeof r.label === "string" ? r.label.slice(0, 80) : "";
    const see = r.see === "owner" || r.see === "hosts" ? r.see : "all";
    const edit = r.edit === "host" || r.edit === "both" ? r.edit : "owner";
    const color =
      r.color === "blue" || r.color === "green" || r.color === "gold" || r.color === "purple"
        ? r.color
        : "red";
    const min = r.min === null || r.min === undefined || r.min === "" ? null : Number(r.min);
    const max = r.max === null || r.max === undefined || r.max === "" ? null : Number(r.max);
    const options = Array.isArray(r.options)
      ? r.options
          .map((o) => String(o).trim())
          .filter(Boolean)
          .slice(0, 40)
      : undefined;
    const columns = Array.isArray(r.columns)
      ? r.columns
          .map((c) => String(c).trim())
          .filter(Boolean)
          .slice(0, 8)
      : undefined;
    out.push({
      id,
      key,
      kind,
      label,
      span,
      ...(x !== undefined ? { x } : {}),
      ...(y !== undefined ? { y } : {}),
      ...(h !== undefined ? { h } : {}),
      ...(framed !== undefined ? { framed } : {}),
      ...(rowSpan !== undefined ? { rowSpan } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(imageFit !== undefined ? { imageFit } : {}),
      ...(typeof r.hint === "string" ? { hint: r.hint.slice(0, 200) } : {}),
      see,
      edit,
      min: min !== null && Number.isFinite(min) ? min : null,
      max: max !== null && Number.isFinite(max) ? max : null,
      ...(r.defaultValue !== undefined ? { defaultValue: r.defaultValue } : {}),
      ...(color !== undefined ? { color } : {}),
      ...(options !== undefined ? { options } : {}),
      ...(columns !== undefined ? { columns } : {}),
      ...(r.tactical !== undefined && ["number", "dots", "resource"].includes(kind)
        ? { tactical: tacticalBinding.parse(r.tactical) }
        : {}),
      ...(typeof r.expression === "string" ? { expression: r.expression.trim().slice(0, 80) } : {}),
      ...(typeof r.noteText === "string" ? { noteText: r.noteText.slice(0, 1000) } : {}),
    });
  }
  try {
    for (const key of ["movement", "vision"] as const) {
      const sources = out.filter((w) => w.tactical?.[key]);
      if (sources.length > 1) throw Error("同一种战棋公式只能配置一次");
      const expr = sources[0]?.tactical?.[key];
      if (expr)
        validateTacticalFormula(expr, (field) => {
          const ref = out.find((w) => w.key === field);
          if (!ref || !["number", "resource", "dots"].includes(ref.kind) || ref.see !== "all")
            throw Error("移动和视野公式仅能引用公开数值字段");
        });
    }
    if (out.some((w) => w.tactical?.downAt !== undefined && w.see !== "all"))
      throw Error("倒地条件需要公开字段");
  } catch (e) {
    throw new ApiError(400, "INVALID_TEMPLATE", (e as Error).message);
  }
  return out;
}

function projectWidgetValue(w: CustomWidget, val: unknown): unknown {
  if (w.kind === "resource") {
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const r = val as { current?: unknown; max?: unknown };
      const cur = Number(r.current);
      const max = Number(r.max);
      return {
        current: Number.isFinite(cur) ? cur : 0,
        max: Number.isFinite(max) ? max : 0,
      };
    }
    return val ?? null;
  }
  if (w.kind === "list") {
    if (!Array.isArray(val)) return [];
    const cols = w.columns?.length ? w.columns : ["名称", "数量", "说明"];
    return val.map((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) return {};
      const src = row as Record<string, unknown>;
      const clean: Record<string, unknown> = {};
      if (typeof src.id === "string") clean.id = src.id;
      for (const col of cols) {
        if (Object.hasOwn(src, col)) clean[col] = src[col];
      }
      return clean;
    });
  }
  if (
    val === null ||
    val === undefined ||
    typeof val === "string" ||
    typeof val === "number" ||
    typeof val === "boolean"
  ) {
    return val;
  }
  return null;
}

function widgetView(w: CustomWidget): CustomWidget {
  return {
    id: w.id,
    key: w.key,
    kind: w.kind,
    label: w.label,
    span: w.span,
    ...(w.x !== undefined ? { x: w.x } : {}),
    ...(w.y !== undefined ? { y: w.y } : {}),
    ...(w.h !== undefined ? { h: w.h } : {}),
    ...(w.framed !== undefined ? { framed: w.framed } : {}),
    ...(w.rowSpan !== undefined ? { rowSpan: w.rowSpan } : {}),
    ...(w.height !== undefined ? { height: w.height } : {}),
    ...(w.imageFit !== undefined ? { imageFit: w.imageFit } : {}),
    ...(w.hint !== undefined ? { hint: w.hint } : {}),
    see: w.see,
    edit: w.edit,
    ...(w.min !== undefined ? { min: w.min } : {}),
    ...(w.max !== undefined ? { max: w.max } : {}),
    ...(w.defaultValue !== undefined
      ? { defaultValue: projectWidgetValue(w, w.defaultValue) }
      : {}),
    ...(w.color !== undefined ? { color: w.color } : {}),
    ...(Array.isArray(w.options) ? { options: w.options.map((o) => String(o)) } : {}),
    ...(Array.isArray(w.columns) ? { columns: w.columns.map((c) => String(c)) } : {}),
    ...(w.tactical ? { tactical: w.tactical } : {}),
    ...(w.expression !== undefined ? { expression: w.expression } : {}),
    ...(w.noteText !== undefined ? { noteText: w.noteText } : {}),
  };
}

function visibleWidgetsFor(
  widgets: readonly CustomWidget[],
  access: { isOwner: boolean; host: boolean; secrets: boolean },
): CustomWidget[] {
  return widgets.filter((w) => canViewerSeeWidget(w, access));
}

function visibleValuesFor(
  values: Record<string, unknown> | undefined,
  visibleWidgets: readonly CustomWidget[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!values) return out;
  for (const w of visibleWidgets) {
    if (Object.hasOwn(values, w.key)) {
      out[w.key] = projectWidgetValue(w, values[w.key]);
    }
  }
  return out;
}

type FieldVisibility = "all" | "owner" | "hosts";

function fieldVisRank(see: FieldVisibility | undefined): 0 | 1 | 2 {
  if (see === "hosts") return 2;
  if (see === "owner") return 1;
  return 0;
}

function strictestFieldVisibility(
  referencedKeys: Iterable<string>,
  widgets: readonly CustomWidget[],
): FieldVisibility {
  const byKey = new Map(widgets.map((w) => [w.key, w]));
  let maxRank: 0 | 1 | 2 = 0;
  for (const k of referencedKeys) {
    const r = fieldVisRank(byKey.get(k)?.see);
    if (r > maxRank) maxRank = r;
  }
  return maxRank === 2 ? "hosts" : maxRank === 1 ? "owner" : "all";
}

function isSecretVisibility(see: FieldVisibility | undefined): boolean {
  return fieldVisRank(see) > 0;
}

function extractNumericFieldVal(raw: unknown, defaultValue: unknown): number {
  const v = raw !== undefined ? raw : defaultValue;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const cur = Number((v as { current?: unknown }).current);
    if (Number.isFinite(cur)) return cur;
  }
  return 0;
}

function projectCustomSheet(
  doc: CustomSheetDoc,
  template: TableTemplateDoc | null,
  viewerId: string,
  access: { host: boolean; secrets: boolean },
) {
  const isOwner = doc.ownerId === viewerId;
  const visWidgets = visibleWidgetsFor(template?.widgets ?? [], {
    isOwner,
    host: access.host,
    secrets: access.secrets,
  });
  const visibleValues = visibleValuesFor(doc.values, visWidgets);
  return {
    tableId: doc.tableId,
    ownerId: doc.ownerId,
    ownerName: doc.ownerName,
    characterName: doc.characterName,
    values: visibleValues,
    version: doc.version ?? 1,
    canEdit: isOwner || access.host,
    isOwner,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

const PORTRAIT_URL_RE =
  /^(?:https?:\/\/|data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$)/i;

function extractPortraitUrl(
  visibleWidgets: readonly CustomWidget[],
  visibleValues: Record<string, unknown>,
): string | null {
  const portraitWidget = visibleWidgets.find((w) => w.kind === "portrait");
  if (!portraitWidget) return null;
  const raw = Object.hasOwn(visibleValues, portraitWidget.key)
    ? visibleValues[portraitWidget.key]
    : portraitWidget.defaultValue;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || !PORTRAIT_URL_RE.test(trimmed)) return null;
  return trimmed;
}

function extractSummaryStats(
  visibleWidgets: readonly CustomWidget[],
  visibleValues: Record<string, unknown>,
  maxItems = 4,
): Array<{ label: string; value: string }> {
  const stats: Array<{ label: string; value: string }> = [];
  for (const w of visibleWidgets) {
    if (stats.length >= maxItems) break;
    if (w.kind !== "resource" && w.kind !== "number" && w.kind !== "dots") continue;
    const raw = Object.hasOwn(visibleValues, w.key) ? visibleValues[w.key] : w.defaultValue;
    if (raw === undefined || raw === null || raw === "") continue;
    const label = (w.label || w.key).slice(0, 24);
    if (w.kind === "resource" && typeof raw === "object" && !Array.isArray(raw)) {
      const r = raw as { current?: unknown; max?: unknown };
      const cur = Number(r.current ?? 0);
      const max = Number(r.max ?? 0);
      if (Number.isFinite(cur) && Number.isFinite(max)) {
        stats.push({ label, value: `${cur}/${max}` });
      }
    } else if (typeof raw === "number" || typeof raw === "string") {
      stats.push({ label, value: String(raw).slice(0, 24) });
    }
  }
  return stats;
}

export function createDiceChatModule(options: { seats?: number; peerHosting?: boolean } = {}) {
  const seats = options.seats ?? defaultSeats;
  const peerHosting = options.peerHosting ?? true;
  return defineModule<DiceChat>({
    id: "dice-chat",
    name: "通用团",
    version: "0.8.0",
    sdk: "0.3.16",
    card: { material: "pixel" },
    routePrefixes: ["/dice-chat"],
    capabilities: [
      "dice-chat",
      CUSTOM_TROUPE_CAPABILITY,
      "dice-chat.dice-bridge-v1",
      "dice-chat.scenario-studio-v1",
    ],
    tables: {
      openHosting: true,
      peerHosting,
      features: { tacticalMap: true },
      tactical: {
        turns: ["shared", "ordered"],
        downVision: "host",
        downMove: "host",
        exhaust: true,
        annotations: 3,
        volume: 0.35,
      },
      tacticalCards: (instance, _table, generic) =>
        generic ? instance.cards(generic) : Promise.resolve([]),
      generic: {
        kind: "session",
        async join(_module: DiceChat, table: GenericTable) {
          if (table.participantIds.length >= seats)
            throw new ApiError(409, "DICE_CHAT_FULL", `这张桌最多坐 ${seats} 位玩家。`);
        },
        async started(module: DiceChat, table: GenericTable) {
          await module.chat.system(
            table.id,
            "跑团开始了！可以自由掷骰，或使用本桌角色卡上的快捷骰点。",
          );
        },
        async ended(module: DiceChat, table: GenericTable) {
          await module.chat.system(table.id, "这张桌已经结束。");
        },
      },
    },
    dice: { freeRolls: true },
    realtime: { spectators: true },
    contract: async () => {
      const jsonReq = (schema: Record<string, unknown>) => ({
        required: true,
        content: { "application/json": { schema } },
      });
      const widgetProps = {
        id: str,
        key: str,
        kind: en(
          "heading",
          "divider",
          "spacer",
          "portrait",
          "text",
          "textarea",
          "number",
          "resource",
          "select",
          "checkbox",
          "dots",
          "list",
          "dice",
          "note",
        ),
        label: str,
        span: int,
        x: int,
        y: int,
        h: int,
        framed: bool,
        rowSpan: int,
        height: int,
        imageFit: nullable(en("contain", "cover")),
        hint: nullable(str),
        see: en("all", "owner", "hosts"),
        edit: en("owner", "host", "both"),
        min: nullable(num),
        max: nullable(num),
        defaultValue: {},
        color: nullable(en("red", "blue", "green", "gold", "purple")),
        options: nullable(arr(str)),
        columns: nullable(arr(str)),
        tactical: obj({ movement: str, vision: str, downAt: num, bar: bool }),
        expression: nullable(str),
        noteText: nullable(str),
      };
      return {
        schemas: {
          DiceChatWidget: obj(widgetProps, ["id", "key", "kind", "label", "span", "see", "edit"]),
          DiceChatWidgetInput: obj(widgetProps, ["kind"]),
          DiceChatTemplate: obj(
            {
              id: str,
              name: str,
              description: str,
              sheetStyle: en("paper", "cards"),
              backgroundImage: nullable(str),
              backgroundMode: en("stretch", "cover", "tile"),
              widgetBgColor: nullable(str),
              widgetOpacity: int,
              widgets: arr(ref("DiceChatWidget")),
              builtin: bool,
              createdBy: str,
              createdByName: str,
              createdAt: date,
              updatedAt: date,
            },
            [
              "id",
              "name",
              "description",
              "sheetStyle",
              "widgets",
              "createdBy",
              "createdByName",
              "createdAt",
              "updatedAt",
            ],
          ),
          DiceChatDeleted: obj({ deleted: bool, id: str }, ["deleted", "id"]),
          DiceChatTableTemplate: obj(
            {
              tableId: str,
              sourceTemplateId: nullable(str),
              name: str,
              description: str,
              sheetStyle: en("paper", "cards"),
              backgroundImage: nullable(str),
              backgroundMode: en("stretch", "cover", "tile"),
              widgetBgColor: nullable(str),
              widgetOpacity: int,
              widgets: arr(ref("DiceChatWidget")),
              version: int,
              updatedBy: str,
              updatedAt: date,
            },
            [
              "tableId",
              "sourceTemplateId",
              "name",
              "description",
              "sheetStyle",
              "widgets",
              "version",
              "updatedBy",
              "updatedAt",
            ],
          ),
          DiceChatTableSettings: obj(
            {
              tableId: str,
              defaultDie: int,
              version: int,
              updatedAt: nullable(date),
            },
            ["tableId", "defaultDie", "version", "updatedAt"],
          ),
          DiceChatCustomSheet: obj(
            {
              tableId: str,
              ownerId: str,
              ownerName: str,
              characterName: str,
              values: obj({}),
              version: int,
              canEdit: bool,
              isOwner: bool,
              updatedAt: date,
            },
            [
              "tableId",
              "ownerId",
              "ownerName",
              "characterName",
              "values",
              "version",
              "canEdit",
              "isOwner",
              "updatedAt",
            ],
          ),
          DiceChatCommandResult: obj({
            defaultDie: int,
            defaultDieChanged: bool,
            defaultDieVersion: int,
            rolls: arr(ref("DiceRoll")),
            reply: str,
            sheetUpdated: bool,
          }),
          DiceChatStatHighlight: obj({ label: str, value: str }, ["label", "value"]),
          DiceChatOwnedSheet: obj(
            {
              tableId: str,
              tableTitle: str,
              tableStatus: en("recruiting", "active", "settling", "ended"),
              ownerId: str,
              ownerName: str,
              characterName: str,
              portraitUrl: nullable(str),
              sheetStyle: en("paper", "cards"),
              backgroundImage: nullable(str),
              backgroundMode: en("stretch", "cover", "tile"),
              widgetBgColor: nullable(str),
              widgetOpacity: int,
              values: obj({}),
              widgets: arr(ref("DiceChatWidget")),
              summaryStats: arr(ref("DiceChatStatHighlight")),
              version: int,
              isHost: bool,
              updatedAt: date,
            },
            [
              "tableId",
              "tableTitle",
              "tableStatus",
              "ownerId",
              "ownerName",
              "characterName",
              "portraitUrl",
              "sheetStyle",
              "values",
              "widgets",
              "summaryStats",
              "version",
              "isHost",
              "updatedAt",
            ],
          ),
          DiceChatTableCounts: obj(
            {
              total: int,
              active: int,
              recruiting: int,
              ended: int,
            },
            ["total", "active", "recruiting", "ended"],
          ),
          DiceChatOverviewTable: obj(
            {
              id: str,
              title: str,
              status: en("recruiting", "active", "settling", "ended"),
              role: en("host", "player"),
              playerCount: int,
              defaultDie: int,
              updatedAt: date,
            },
            ["id", "title", "status", "role", "playerCount", "defaultDie", "updatedAt"],
          ),
          DiceChatOverviewSheet: obj(
            {
              tableId: str,
              tableTitle: str,
              tableStatus: en("recruiting", "active", "settling", "ended"),
              characterName: str,
              portraitUrl: nullable(str),
              updatedAt: date,
            },
            ["tableId", "tableTitle", "tableStatus", "characterName", "portraitUrl", "updatedAt"],
          ),
          DiceChatOverviewTemplate: obj(
            {
              id: str,
              name: str,
              sheetStyle: en("paper", "cards"),
              widgetCount: int,
              updatedAt: date,
            },
            ["id", "name", "sheetStyle", "widgetCount", "updatedAt"],
          ),
          DiceChatDiceStats: obj(
            {
              totalRolls: int,
              checks: int,
              critSuccess: int,
              critFail: int,
              lastRollAt: nullable(date),
            },
            ["totalRolls", "checks", "critSuccess", "critFail", "lastRollAt"],
          ),
          DiceChatOverview: obj(
            {
              joinedTables: ref("DiceChatTableCounts"),
              hostedTables: ref("DiceChatTableCounts"),
              ownedSheets: obj({ total: int, withPortrait: int }, ["total", "withPortrait"]),
              createdTemplates: obj({ total: int, publishedTableTemplates: int }, [
                "total",
                "publishedTableTemplates",
              ]),
              diceStats: ref("DiceChatDiceStats"),
              activeTables: arr(ref("DiceChatOverviewTable")),
              recentSheets: arr(ref("DiceChatOverviewSheet")),
              recentTemplates: arr(ref("DiceChatOverviewTemplate")),
            },
            [
              "joinedTables",
              "hostedTables",
              "ownedSheets",
              "createdTemplates",
              "diceStats",
              "activeTables",
              "recentSheets",
              "recentTemplates",
            ],
          ),
        },
        routes: [
          {
            path: "/dice-chat/overview",
            method: "get",
            summary:
              "Dice-chat: personal overview workbench (joined/hosted tables, held sheets, created templates, and dice stats)",
            response: ref("DiceChatOverview"),
          },
          {
            path: "/dice-chat/my-sheets",
            method: "get",
            summary:
              "Dice-chat: bookshelf listing of all custom character sheets owned by the caller across dice-chat tables",
            response: arr(ref("DiceChatOwnedSheet")),
          },
          {
            path: "/dice-chat/templates",
            method: "get",
            summary:
              "Dice-chat: list the caller's reusable custom sheet templates (peer access for GMs and players)",
            response: arr(ref("DiceChatTemplate")),
          },
          {
            path: "/dice-chat/templates",
            method: "post",
            summary: "Dice-chat: create a reusable custom sheet template",
            requestBody: jsonReq(
              obj(
                {
                  name: str,
                  description: str,
                  sheetStyle: en("paper", "cards"),
                  backgroundImage: nullable(str),
                  backgroundMode: en("stretch", "cover", "tile"),
                  widgetBgColor: nullable(str),
                  widgetOpacity: int,
                  widgets: arr(ref("DiceChatWidgetInput")),
                },
                ["name"],
              ),
            ),
            status: ["201"],
            response: ref("DiceChatTemplate"),
          },
          {
            path: "/dice-chat/templates/{id}",
            method: "patch",
            summary: "Dice-chat: update a reusable custom sheet template",
            requestBody: jsonReq(
              obj({
                name: str,
                description: str,
                sheetStyle: en("paper", "cards"),
                backgroundImage: nullable(str),
                backgroundMode: en("stretch", "cover", "tile"),
                widgetBgColor: nullable(str),
                widgetOpacity: int,
                widgets: arr(ref("DiceChatWidgetInput")),
              }),
            ),
            response: ref("DiceChatTemplate"),
          },
          {
            path: "/dice-chat/templates/{id}",
            method: "delete",
            summary: "Dice-chat: delete a reusable custom sheet template",
            response: ref("DiceChatDeleted"),
          },
          {
            path: "/dice-chat/tables/{tableId}/template",
            method: "get",
            summary:
              "Dice-chat: read a table's custom sheet template (null when unconfigured; host-only widgets filtered by viewer permissions)",
            response: nullable(ref("DiceChatTableTemplate")),
          },
          {
            path: "/dice-chat/tables/{tableId}/template",
            method: "put",
            summary:
              "Dice-chat: publish or update a table's custom sheet template (table host only)",
            requestBody: jsonReq(
              obj(
                {
                  name: str,
                  description: str,
                  sheetStyle: en("paper", "cards"),
                  backgroundImage: nullable(str),
                  backgroundMode: en("stretch", "cover", "tile"),
                  widgetBgColor: nullable(str),
                  widgetOpacity: int,
                  widgets: arr(ref("DiceChatWidgetInput")),
                  sourceTemplateId: nullable(str),
                },
                ["name"],
              ),
            ),
            response: ref("DiceChatTableTemplate"),
          },
          {
            path: "/dice-chat/tables/{tableId}/settings",
            method: "get",
            summary: "Dice-chat: read per-table dice settings (defaultDie 1..1000 and version)",
            response: ref("DiceChatTableSettings"),
          },
          {
            path: "/dice-chat/tables/{tableId}/settings",
            method: "put",
            summary: "Dice-chat: update per-table default die (1..1000, table host only)",
            requestBody: jsonReq(
              obj(
                {
                  defaultDie: { type: "integer", minimum: 1, maximum: 1000 },
                },
                ["defaultDie"],
              ),
            ),
            response: ref("DiceChatTableSettings"),
          },
          {
            path: "/dice-chat/tables/{tableId}/custom-sheets",
            method: "get",
            summary:
              "Dice-chat: list custom character sheets at a table, filtered by field visibility",
            response: arr(ref("DiceChatCustomSheet")),
          },
          {
            path: "/dice-chat/tables/{tableId}/custom-sheets/{ownerId}",
            method: "put",
            summary: "Dice-chat: create or atomically merge-update a custom character sheet",
            requestBody: jsonReq(
              obj({
                characterName: str,
                values: obj({}),
              }),
            ),
            response: ref("DiceChatCustomSheet"),
          },
          {
            path: "/dice-chat/tables/{tableId}/custom-sheets/{ownerId}/roll",
            method: "post",
            summary: "Dice-chat: trigger a quick-dice widget on a custom character sheet",
            requestBody: jsonReq(
              obj(
                {
                  widgetId: str,
                  visibility: en("table", "hosts"),
                },
                ["widgetId"],
              ),
            ),
            response: ref("DiceRoll"),
          },
          {
            path: "/dice-chat/tables/{tableId}/command",
            method: "post",
            summary:
              "Dice-chat: execute a slash dice command (/r, /ra, /rb, /rp, /sc, /st, /set, /help)",
            requestBody: jsonReq(
              obj(
                {
                  command: str,
                  builtin: bool,
                  scene: str,
                  faction: str,
                  expression: str,
                  purpose: str,
                  visibility: en("table", "hosts", "private"),
                },
                ["command"],
              ),
            ),
            response: ref("DiceChatCommandResult"),
          },
        ],
      };
    },
    sheets: {
      format: 1,
      kinds: [
        {
          id: "character",
          label: "角色",
          seat: "optional",
          // A host may seat their own characters at their table as NPCs.
          hostSeat: true,
          limit: 10,
          groups: [
            {
              id: "basics",
              label: "基本",
              fields: [
                { id: "concept", type: "text", label: "概念", hint: "一句话说明这个角色。" },
                { id: "notes", type: "text", label: "笔记", multiline: true, see: "owner" },
                {
                  id: "hostNote",
                  type: "text",
                  label: "主持人备注",
                  multiline: true,
                  see: "hosts",
                  edit: "host",
                },
              ],
            },
            {
              id: "stats",
              label: "数值",
              fields: [
                { id: "might", type: "integer", label: "力", min: 0, max: 10, default: 3 },
                { id: "wits", type: "integer", label: "智", min: 0, max: 10, default: 3 },
                { id: "total", type: "integer", label: "合计", computed: true },
                {
                  id: "luck",
                  type: "resource",
                  label: "运气",
                  max: 10,
                  default: { current: 3, max: 3 },
                  edit: "both",
                },
              ],
            },
            {
              id: "gear",
              label: "物品",
              fields: [
                {
                  id: "items",
                  type: "list",
                  label: "物品",
                  maxItems: 20,
                  item: [
                    { id: "name", type: "text", label: "名称", maxLength: 60 },
                    { id: "count", type: "integer", label: "数量", min: 0, max: 99, default: 1 },
                  ],
                },
              ],
            },
          ],
          actions: [
            {
              id: "roll",
              label: "掷骰",
              hint: "掷 1d20，加上选中的数值。",
              group: "stats",
              params: [
                {
                  id: "stat",
                  type: "choice",
                  label: "数值",
                  options: [
                    { value: "might", label: "力" },
                    { value: "wits", label: "智" },
                  ],
                },
              ],
            },
            { id: "use", label: "使用", hint: "用掉一件。", list: "items" },
          ],
        },
      ],
      compute: (_module, sheet) => ({
        total: (sheet.values.might as number) + (sheet.values.wits as number),
      }),
      async run(module, call) {
        if (call.action === "roll") {
          const stat = call.params.stat as string;
          const value = call.sheet.values[stat] as number;
          const expression = value > 0 ? `1d20+${value}` : "1d20";
          const roll = await call.roll(expression, {
            purpose: `${statLabels[stat]}（${expression}）`,
          });
          await call.say(`${call.sheet.name}以${statLabels[stat]}掷骰：${roll.total}。`);
          return;
        }
        const item = call.item!;
        const count = item.count as number;
        if (count < 1) throw new ApiError(409, "DICE_CHAT_NONE_LEFT", "这件物品已经用完了。");
        const rows = (call.sheet.values.items as Record<string, unknown>[]).map((row) =>
          row.id === item.id ? { ...row, count: count - 1 } : row,
        );
        await module.sheets.update(call.sheet.id, { items: rows }, { version: call.sheet.version });
        await call.say(`${call.sheet.name}用掉了一件「${item.name as string}」。`);
      },
    },
    async register(ctx) {
      const { app, storage, tables, dice: diceService, chat } = ctx;
      ctx.diceBridge?.registerSheet?.((tableId, userId) => diceSheet(storage, tableId, userId));
      const dice = diceService.registerModule();
      const templatesCol = storage.collection<TemplateDoc>("dice-chatTemplates");
      const tableTemplatesCol = storage.collection<TableTemplateDoc>("dice-chatTableTemplates");
      const customSheetsCol = storage.collection<CustomSheetDoc>("dice-chatCustomSheets");
      const tableSettingsCol = storage.collection<TableSettingsDoc>("dice-chatTableSettings");
      const outcomesCol = storage.collection<CheckOutcomeDoc>("dice-chatCheckOutcomes");
      await outcomesCol.createIndex({ actorId: 1, tier: 1 });
      await dice.recover(customSheetsCol);

      function postCommittedSystem(label: string, tableId: string, text: string) {
        // Reuse the operation ID if chat stored the message before reporting a write failure.
        const operationId = randomUUID();
        return dice.retryCommitted(`dice-chat ${label} system message (${tableId})`, () =>
          chat.system(tableId, text, operationId),
        );
      }

      const wrap =
        <Req, Rep>(fn: (req: Req, reply: Rep) => Promise<unknown>) =>
        async (req: Req, reply: Rep) => {
          try {
            return await fn(req, reply);
          } catch (err) {
            const e = err as { status?: number; code?: string; message?: string };
            if (typeof e.status === "number" && e.status >= 400 && e.status < 600 && e.code) {
              return (reply as { code(s: number): { send(b: unknown): unknown } })
                .code(e.status)
                .send({ error: { code: e.code, message: e.message || "请求失败。" } });
            }
            throw err;
          }
        };

      /**
       * `wrap` for a route of a table that rolls or posts: it runs in the channel the request names
       * (`scene` or `faction` of the table's map), so its rolls and messages go there; without one,
       * to the whole table. What names a channel never falls back to the whole table.
       */
      const wrapInChannel = (fn: (req: any) => Promise<unknown>) =>
        wrap(async (req: any) => {
          const { scene, faction } = (req.body ?? {}) as { scene?: unknown; faction?: unknown };
          const to = {
            scene: channelBody.scene.parse(scene ?? undefined),
            faction: channelBody.faction.parse(faction ?? undefined),
          };
          if (to.scene === undefined && to.faction === undefined) return fn(req);
          const scenes = ctx.tactical?.scenes;
          if (!scenes) throw new ApiError(409, "SCENE_CHAT_OFF", "本桌当前没有开启场景频道。");
          const { tableId } = req.params as { tableId: string };
          return scenes.speakIn(tableId, await scenes.tag(tableId, req.user, to), () => fn(req));
        });

      async function rollAndRecord(request: {
        tableId: string;
        actorId: string;
        expression: string;
        purpose: string;
        visibility: "table" | "hosts" | "private";
      }) {
        const batch = dice.batch();
        let draft;
        try {
          draft = batch.roll(request);
        } catch (err) {
          throw new ApiError(400, "INVALID_DICE_EXPRESSION", (err as Error).message);
        }
        await dice.record(batch.drafts);
        return {
          id: draft._id,
          module: draft.module,
          tableId: draft.tableId,
          actorId: draft.actorId,
          expression: draft.expression,
          terms: draft.terms,
          modifier: draft.modifier,
          total: draft.total,
          purpose: draft.purpose,
          visibility: draft.visibility,
          ...channelView(draft),
          createdAt: draft.createdAt.toISOString(),
          adjustments: [] as [],
        };
      }

      async function getTableDefaultDie(tableId: string): Promise<number> {
        const doc = await tableSettingsCol.findOne({ _id: tableId });
        return clampDefaultDie(doc?.defaultDie, 100);
      }

      async function recordConstantRoll(opts: {
        tableId: string;
        actorId: string;
        expression: string;
        sides: number;
        total: number;
        purpose: string;
        visibility: "table" | "hosts" | "private";
      }): Promise<SyntheticRollResult> {
        // Parse explicit D1 terms so persisted terms/modifier match total accurately.
        const compact = opts.expression.replace(/\s+/g, "").toLowerCase();
        const terms: DiceRollDoc["terms"] = [];
        let diceSum = 0;
        const termRe = /([+-]?)(\d*)d1(?![0-9])(?:(kh|kl)(\d+))?/g;
        let m: RegExpExecArray | null;
        while ((m = termRe.exec(compact)) !== null) {
          const sign: 1 | -1 = m[1] === "-" ? -1 : 1;
          const count = Math.max(1, Math.min(100, m[2] ? Number(m[2]) : 1));
          const keepMode = m[3] === "kh" ? "highest" : m[3] === "kl" ? "lowest" : null;
          const keepCount = keepMode ? Math.max(1, Math.min(count, Number(m[4]))) : count;
          const faces = Array.from({ length: count }, () => 1);
          const kept = Array.from({ length: count }, (_, idx) => idx < keepCount);
          terms.push({
            sign,
            count,
            sides: 1,
            keep: keepMode ? { mode: keepMode, count: keepCount } : null,
            faces,
            kept,
          });
          diceSum += sign * keepCount;
        }
        // Pure constant expressions (e.g. `2+3`) carry no dice terms — represent via modifier only
        // so history never records impossible faces on a 1-sided die.
        const modifier = terms.length ? opts.total - diceSum : opts.total;
        const doc: DiceRollDoc = {
          _id: randomUUID(),
          kind: "roll",
          module: "dice-chat",
          tableId: opts.tableId,
          actorId: opts.actorId,
          expression: opts.expression,
          terms,
          modifier,
          total: opts.total,
          purpose: opts.purpose.slice(0, 500),
          visibility: opts.visibility,
          ...currentChannel(opts.tableId),
          createdAt: new Date(),
        };
        await dice.record([doc]);
        return {
          id: doc._id,
          module: doc.module,
          tableId: doc.tableId ?? opts.tableId,
          actorId: doc.actorId,
          expression: doc.expression,
          terms: doc.terms,
          modifier: doc.modifier,
          total: doc.total,
          purpose: doc.purpose,
          visibility: doc.visibility,
          ...channelView(doc),
          createdAt: doc.createdAt.toISOString(),
          adjustments: [],
        };
      }

      /**
       * Keeps the outcome of a check the module judged, under its roll's id, for the roller's
       * statistics. The roll is recorded first; like any follow-up of a committed write this never
       * throws, a failure is retried in the background, and a replay changes nothing.
       */
      function keepOutcome(
        roll: { id: string },
        tableId: string,
        actorId: string,
        outcome: CheckOutcome,
      ) {
        return dice.retryCommitted(`dice-chat check outcome ${roll.id}`, async () => {
          await outcomesCol.updateOne(
            { _id: roll.id },
            {
              $setOnInsert: {
                tableId,
                actorId,
                tier: outcome.tier,
                success: outcome.success,
                createdAt: new Date(),
              },
            },
            { upsert: true },
          );
        });
      }

      async function executeSingleCheck(opts: {
        tableId: string;
        actorId: string;
        actorName: string;
        spec: ParsedCheckSpec;
        defaultDie: number;
        visibility: "table" | "hosts";
      }): Promise<{
        roll: unknown;
        line: string;
        finalVal: number;
        tier: string;
        success: boolean;
      }> {
        const { tableId, actorId, actorName, spec, defaultDie, visibility } = opts;
        const bp = spec.bonusPenalty;
        const reasonTail = spec.reason ? `（${spec.reason}）` : "";

        // 1-sided default die
        if (defaultDie === 1) {
          const outcome = judgeCheck(1, spec.target, 1);
          const line = `${actorName} 进行「${spec.label}」判定${reasonTail}：D1 = 1 / ${spec.target} 【${outcome.tier}】`;
          const roll = await recordConstantRoll({
            tableId,
            actorId,
            expression: "1d1",
            sides: 1,
            total: 1,
            purpose: line,
            visibility,
          });
          await keepOutcome(roll, tableId, actorId, outcome);
          return { roll, line, finalVal: 1, tier: outcome.tier, success: outcome.success };
        }

        // Standard / Bonus / Penalty check
        if (bp && defaultDie === 100) {
          const batch = dice.batch();
          let draft;
          try {
            draft = batch.roll({
              tableId,
              actorId,
              expression: "1d100",
              purpose: `${actorName} 进行「${spec.label}」${bp.kind === "b" ? "奖励骰" : "惩罚骰"}判定${reasonTail}（目标 ${spec.target}）`,
              visibility,
            });
          } catch (err) {
            throw new ApiError(400, "INVALID_DICE_EXPRESSION", (err as Error).message);
          }
          const calc = applyD100BonusPenalty(draft.total, bp.kind, bp.count);
          const outcome = judgeCheck(calc.finalRoll, spec.target, 100);
          const bpTag = bp.kind === "b" ? `奖励骰×${bp.count}` : `惩罚骰×${bp.count}`;
          const adjPurpose = `${bpTag}，候选 [${calc.candidates.join(" / ")}]`;
          draft.purpose = `${actorName} 进行「${spec.label}」判定${reasonTail}（${adjPurpose} → 最终 ${calc.finalRoll} / ${spec.target}）`;
          const adjFaces = [{ term: 0, index: 0, from: draft.total, to: calc.finalRoll }];
          const adjResult = { from: draft.total, to: calc.finalRoll };
          // Persist both roll and adjustment before announcing to Socket.IO so all clients see the
          // adjusted final roll immediately and receive the exact persisted adjustment id.
          const [persisted] = await dice.recordWithAdjustments(batch.drafts, [
            {
              rollId: draft._id,
              actorId,
              key: `bp:${draft._id}`,
              purpose: adjPurpose,
              faces: adjFaces,
              result: adjResult,
            },
          ]);
          const rollWithAdj = {
            ...persisted,
            createdAt: persisted.createdAt.toISOString(),
            adjustments: persisted.adjustments.map((a) => ({
              ...a,
              createdAt: a.createdAt.toISOString(),
            })),
          };
          const line = `${actorName} 进行「${spec.label}」判定${reasonTail}（${adjPurpose}）：D100 = ${calc.finalRoll} / ${spec.target} 【${outcome.tier}】`;
          await keepOutcome(persisted, tableId, actorId, outcome);
          return {
            roll: rollWithAdj,
            line,
            finalVal: calc.finalRoll,
            tier: outcome.tier,
            success: outcome.success,
          };
        }

        const expr = bp
          ? `${1 + bp.count}d${defaultDie}${bp.kind === "b" ? "kl1" : "kh1"}`
          : `1d${defaultDie}`;
        const rolled = await rollAndRecord({
          tableId,
          actorId,
          expression: expr,
          purpose: `${actorName} 进行「${spec.label}」判定${reasonTail}（D${defaultDie} 目标 ${spec.target}）`,
          visibility,
        });
        const outcome = judgeCheck(rolled.total, spec.target, defaultDie);
        const bpSuffix = bp
          ? bp.kind === "b"
            ? `（奖励骰×${bp.count}）`
            : `（惩罚骰×${bp.count}）`
          : "";
        const line = `${actorName} 进行「${spec.label}」判定${reasonTail}${bpSuffix}：D${defaultDie} = ${rolled.total} / ${spec.target} 【${outcome.tier}】`;
        await keepOutcome(rolled, tableId, actorId, outcome);
        return {
          roll: rolled,
          line,
          finalVal: rolled.total,
          tier: outcome.tier,
          success: outcome.success,
        };
      }

      const templateView = (t: TemplateDoc) => ({
        id: t._id,
        name: t.name,
        description: t.description,
        sheetStyle: t.sheetStyle === "cards" ? "cards" : "paper",
        backgroundImage: t.backgroundImage ?? null,
        backgroundMode: sanitizeBackgroundMode(t.backgroundMode),
        widgetBgColor: readStoredWidgetBgColor(t.widgetBgColor),
        widgetOpacity: readStoredWidgetOpacity(t.widgetOpacity),
        widgets: (t.widgets ?? []).map(widgetView),
        builtin: Boolean(t.builtin),
        createdBy: t.createdBy,
        createdByName: t.createdByName,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      });

      // 0. Personal overview workbench & owned character sheets bookshelf. Both show only tables
      // the platform still has, the ones `GET /tables` lists: what this module keeps under the id
      // of a table that is gone (a sheet, a table template, settings) is left out of both.

      /** `known` and the module's tables among `ids` that still exist, by id. */
      async function tablesById(user: AuthUser, known: GenericTableEntry[], ids: string[]) {
        const byId = new Map(known.map((e) => [e.table.id, e]));
        const missing = [...new Set(ids)].filter((id) => !byId.has(id));
        for (let i = 0; i < missing.length; i += tableLookup)
          for (const e of await tables.find(user, missing.slice(i, i + tableLookup)))
            byId.set(e.table.id, e);
        return byId;
      }
      /**
       * The caller's sheets at tables that still exist, most recently changed first, at most
       * `limit`, with those tables (and the tables in `known`) by id.
       */
      async function liveSheetsOf(user: AuthUser, known: GenericTableEntry[], limit: number) {
        const refs = await customSheetsCol
          .find({ ownerId: user.id }, { projection: { _id: 1, tableId: 1 } })
          .sort({ updatedAt: -1 })
          .limit(sheetScan)
          .toArray();
        const byId = await tablesById(
          user,
          known,
          refs.map((r) => r.tableId),
        );
        const live = refs
          .filter((r) => byId.has(r.tableId))
          .slice(0, limit)
          .map((r) => r._id);
        const sheets = live.length
          ? await customSheetsCol
              .find({ _id: { $in: live } })
              .sort({ updatedAt: -1 })
              .toArray()
          : [];
        return { sheets, tables: byId };
      }

      app.get(
        "/api/v1/dice-chat/overview",
        wrap(async (req: any) => {
          const user = req.user as AuthUser;
          const uid = user.id;
          const [
            myTables,
            myLibraryTemplates,
            myTableTemplates,
            rolls,
            checks,
            critSuccess,
            critFail,
          ] = await Promise.all([
            tables.involving(user, { limit: tableLookup }),
            templatesCol.find({ createdBy: uid }).sort({ updatedAt: -1 }).limit(200).toArray(),
            tableTemplatesCol
              .find({ updatedBy: uid }, { projection: { _id: 1 } })
              .limit(tableLookup)
              .toArray(),
            dice.actorStats(uid),
            outcomesCol.countDocuments({ actorId: uid }),
            outcomesCol.countDocuments({ actorId: uid, tier: "大成功" }),
            outcomesCol.countDocuments({ actorId: uid, tier: "大失败" }),
          ]);
          const { sheets: mySheets, tables: sheetTables } = await liveSheetsOf(user, myTables, 200);
          const tableMap = await tablesById(
            user,
            [...sheetTables.values()],
            myTableTemplates.map((t) => t._id),
          );
          const publishedTableTemplates = myTableTemplates.filter((t) =>
            tableMap.has(t._id),
          ).length;

          const referencedIds = [
            ...new Set([...myTables.map((e) => e.table.id), ...mySheets.map((s) => s.tableId)]),
          ];
          const [tplDocs, settingDocs] = referencedIds.length
            ? await Promise.all([
                tableTemplatesCol.find({ _id: { $in: referencedIds } }).toArray(),
                tableSettingsCol.find({ _id: { $in: referencedIds } }).toArray(),
              ])
            : [[], []];
          const tplMap = new Map(tplDocs.map((d) => [d._id, d]));
          const dieMap = new Map(
            settingDocs.map((d) => [d._id, clampDefaultDie(d.defaultDie, 100)]),
          );

          const countStatuses = (list: GenericTableEntry[]) => {
            let active = 0;
            let recruiting = 0;
            let ended = 0;
            for (const { table } of list) {
              if (table.status === "ended") ended += 1;
              else if (table.status === "recruiting") recruiting += 1;
              else active += 1;
            }
            return { total: list.length, active, recruiting, ended };
          };

          const hostedList = myTables.filter((e) => e.access.host);
          const joinedList = myTables.filter((e) => e.access.played);

          let withPortrait = 0;
          const recentSheets: Array<{
            tableId: string;
            tableTitle: string;
            tableStatus: GenericTable["status"];
            characterName: string;
            portraitUrl: string | null;
            updatedAt: string;
          }> = [];

          for (const sheet of mySheets) {
            const { table, access } = tableMap.get(sheet.tableId)!;
            const tpl = tplMap.get(sheet.tableId) ?? null;
            const visWidgets = visibleWidgetsFor(tpl?.widgets ?? [], {
              isOwner: true,
              host: access.host,
              secrets: access.secrets,
            });
            const visValues = visibleValuesFor(sheet.values, visWidgets);
            const portraitUrl = extractPortraitUrl(visWidgets, visValues);
            if (portraitUrl) withPortrait += 1;
            if (recentSheets.length < 4) {
              recentSheets.push({
                tableId: sheet.tableId,
                tableTitle: table.title,
                tableStatus: table.status,
                characterName: sheet.characterName,
                portraitUrl,
                updatedAt: sheet.updatedAt.toISOString(),
              });
            }
          }

          const activeTables = myTables
            .filter((e) => e.table.status !== "ended" && (e.access.host || e.access.member))
            .slice(0, 6)
            .map(({ table: t, access }) => ({
              id: t.id,
              title: t.title,
              status: t.status,
              role: access.host ? ("host" as const) : ("player" as const),
              playerCount: t.participantIds.length,
              defaultDie: dieMap.get(t.id) ?? 100,
              updatedAt: t.updatedAt.toISOString(),
            }));

          const recentTemplates = myLibraryTemplates.slice(0, 4).map((t) => ({
            id: t._id,
            name: t.name,
            sheetStyle: t.sheetStyle === "cards" ? ("cards" as const) : ("paper" as const),
            widgetCount: (t.widgets ?? []).length,
            updatedAt: t.updatedAt.toISOString(),
          }));

          return {
            data: {
              joinedTables: countStatuses(joinedList),
              hostedTables: countStatuses(hostedList),
              ownedSheets: { total: mySheets.length, withPortrait },
              createdTemplates: {
                total: myLibraryTemplates.length,
                publishedTableTemplates,
              },
              // Rolls are the platform's count; criticals are the checks this module judged.
              diceStats: {
                totalRolls: rolls.totalRolls,
                checks,
                critSuccess,
                critFail,
                lastRollAt: rolls.lastRollAt ? rolls.lastRollAt.toISOString() : null,
              },
              activeTables,
              recentSheets,
              recentTemplates,
            },
          };
        }),
      );

      app.get(
        "/api/v1/dice-chat/my-sheets",
        wrap(async (req: any) => {
          const user = req.user as AuthUser;
          const { sheets: mySheets, tables: tableMap } = await liveSheetsOf(user, [], 200);
          if (!mySheets.length) return { data: [] };

          const tableIds = [...new Set(mySheets.map((s) => s.tableId))];
          const tplDocs = await tableTemplatesCol.find({ _id: { $in: tableIds } }).toArray();
          const tplMap = new Map(tplDocs.map((t) => [t._id, t]));

          return {
            data: mySheets.map((doc) => {
              const { table, access } = tableMap.get(doc.tableId)!;
              const tpl = tplMap.get(doc.tableId) ?? null;
              const visWidgets = visibleWidgetsFor(tpl?.widgets ?? [], {
                isOwner: true,
                host: access.host,
                secrets: access.secrets,
              });
              const visValues = visibleValuesFor(doc.values, visWidgets);
              return {
                tableId: doc.tableId,
                tableTitle: table.title,
                tableStatus: table.status,
                ownerId: doc.ownerId,
                ownerName: doc.ownerName,
                characterName: doc.characterName,
                portraitUrl: extractPortraitUrl(visWidgets, visValues),
                sheetStyle: tpl?.sheetStyle === "cards" ? "cards" : "paper",
                backgroundImage: tpl?.backgroundImage ?? null,
                backgroundMode: sanitizeBackgroundMode(tpl?.backgroundMode),
                widgetBgColor: readStoredWidgetBgColor(tpl?.widgetBgColor),
                widgetOpacity: readStoredWidgetOpacity(tpl?.widgetOpacity),
                values: visValues,
                widgets: visWidgets.map(widgetView),
                summaryStats: extractSummaryStats(visWidgets, visValues),
                version: doc.version ?? 1,
                isHost: access.host,
                updatedAt: doc.updatedAt.toISOString(),
              };
            }),
          };
        }),
      );

      // 1. Peer reusable sheet template library (both GMs and players manage their own templates,
      // plus read-only built-in example templates visible to every signed-in user)
      app.get(
        "/api/v1/dice-chat/templates",
        wrap(async (req: any) => {
          const list = await templatesCol
            .find({ createdBy: req.user.id })
            .sort({ updatedAt: -1 })
            .limit(100)
            .toArray();
          return { data: [...list.map(templateView), ...BUILTIN_TEMPLATES.map(templateView)] };
        }),
      );

      app.post(
        "/api/v1/dice-chat/templates",
        { bodyLimit: TEMPLATE_WRITE_BODY_LIMIT },
        wrap(async (req: any, reply: any) => {
          const body = (req.body ?? {}) as Record<string, unknown>;
          const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
          if (!name) throw new ApiError(400, "INVALID_TEMPLATE", "请填写角色卡样板名称。");
          const description =
            typeof body.description === "string" ? body.description.trim().slice(0, 300) : "";
          const sheetStyle: SheetStyle = body.sheetStyle === "cards" ? "cards" : "paper";
          const backgroundImage = sanitizeBackgroundImage(body.backgroundImage);
          const backgroundMode = sanitizeBackgroundMode(body.backgroundMode);
          const widgetBgColor = sanitizeWidgetBgColor(body.widgetBgColor);
          const widgetOpacity = sanitizeWidgetOpacity(body.widgetOpacity);
          const widgets = sanitizeWidgets(body.widgets ?? []);
          const now = new Date();
          const doc: TemplateDoc = {
            _id: randomUUID(),
            name,
            description,
            sheetStyle,
            backgroundImage,
            backgroundMode,
            widgetBgColor,
            widgetOpacity,
            widgets,
            createdBy: req.user.id,
            createdByName: req.user.displayName,
            createdAt: now,
            updatedAt: now,
          };
          await templatesCol.insertOne(doc);
          reply.code(201);
          return { data: templateView(doc) };
        }),
      );

      app.patch(
        "/api/v1/dice-chat/templates/:id",
        { bodyLimit: TEMPLATE_WRITE_BODY_LIMIT },
        wrap(async (req: any) => {
          const { id } = req.params as { id: string };
          if (BUILTIN_TEMPLATE_IDS.has(id)) {
            throw new ApiError(
              403,
              "FORBIDDEN",
              "系统内置示例样板为只读，无法修改；请另存为新样板后再编辑。",
            );
          }
          const existing = await templatesCol.findOne({ _id: id });
          if (!existing) throw new ApiError(404, "NOT_FOUND", "样板不存在。");
          if (existing.createdBy !== req.user.id) {
            throw new ApiError(403, "FORBIDDEN", "只能修改自己创建的样板。");
          }
          const body = (req.body ?? {}) as Record<string, unknown>;
          const name =
            typeof body.name === "string" ? body.name.trim().slice(0, 80) : existing.name;
          if (!name) throw new ApiError(400, "INVALID_TEMPLATE", "样板名称不能为空。");
          const description =
            typeof body.description === "string"
              ? body.description.trim().slice(0, 300)
              : existing.description;
          const sheetStyle: SheetStyle =
            body.sheetStyle === "cards" || body.sheetStyle === "paper"
              ? body.sheetStyle
              : (existing.sheetStyle ?? "paper");
          const backgroundImage =
            body.backgroundImage !== undefined
              ? sanitizeBackgroundImage(body.backgroundImage)
              : (existing.backgroundImage ?? null);
          const backgroundMode =
            body.backgroundMode !== undefined
              ? sanitizeBackgroundMode(body.backgroundMode)
              : sanitizeBackgroundMode(existing.backgroundMode);
          const widgetBgColor =
            body.widgetBgColor !== undefined
              ? sanitizeWidgetBgColor(body.widgetBgColor)
              : readStoredWidgetBgColor(existing.widgetBgColor);
          const widgetOpacity =
            body.widgetOpacity !== undefined
              ? sanitizeWidgetOpacity(body.widgetOpacity)
              : readStoredWidgetOpacity(existing.widgetOpacity);
          const widgets =
            body.widgets !== undefined ? sanitizeWidgets(body.widgets) : existing.widgets;
          const updatedAt = new Date();
          await templatesCol.updateOne(
            { _id: id },
            {
              $set: {
                name,
                description,
                sheetStyle,
                backgroundImage,
                backgroundMode,
                widgetBgColor,
                widgetOpacity,
                widgets,
                updatedAt,
              },
            },
          );
          return {
            data: templateView({
              ...existing,
              name,
              description,
              sheetStyle,
              backgroundImage,
              backgroundMode,
              widgetBgColor,
              widgetOpacity,
              widgets,
              updatedAt,
            }),
          };
        }),
      );

      app.delete(
        "/api/v1/dice-chat/templates/:id",
        wrap(async (req: any) => {
          const { id } = req.params as { id: string };
          if (BUILTIN_TEMPLATE_IDS.has(id)) {
            throw new ApiError(403, "FORBIDDEN", "系统内置示例样板为只读，无法删除。");
          }
          const existing = await templatesCol.findOne({ _id: id });
          if (!existing) throw new ApiError(404, "NOT_FOUND", "样板不存在。");
          if (existing.createdBy !== req.user.id) {
            throw new ApiError(403, "FORBIDDEN", "只能删除自己创建的样板。");
          }
          await templatesCol.deleteOne({ _id: id });
          return { data: { deleted: true, id } };
        }),
      );

      // 2. Per-table independent custom sheet template
      app.get(
        "/api/v1/dice-chat/tables/:tableId/template",
        wrap(async (req: any) => {
          const { tableId } = req.params as { tableId: string };
          const seat = await tables.seats(tableId);
          if (!seat || seat.module !== "dice-chat") {
            throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
          }
          const acc = seat.of(req.user);
          if (!acc.viewer)
            throw new ApiError(403, "FORBIDDEN", "仅本桌成员与主持可查看本桌卡面样板。");
          const doc = await tableTemplatesCol.findOne({ _id: tableId });
          if (!doc) return { data: null };
          // Strip host-only (`see: "hosts"`) widgets for non-host / non-secret viewers so
          // host notes, labels, defaultValues, and expressions are never exposed to players.
          const visibleWidgets = visibleWidgetsFor(doc.widgets, {
            isOwner: true,
            host: acc.host,
            secrets: acc.secrets,
          });
          return {
            data: {
              tableId: doc._id,
              sourceTemplateId: doc.sourceTemplateId ?? null,
              name: doc.name,
              description: doc.description,
              sheetStyle: doc.sheetStyle === "cards" ? "cards" : "paper",
              backgroundImage: doc.backgroundImage ?? null,
              backgroundMode: sanitizeBackgroundMode(doc.backgroundMode),
              widgetBgColor: readStoredWidgetBgColor(doc.widgetBgColor),
              widgetOpacity: readStoredWidgetOpacity(doc.widgetOpacity),
              widgets: visibleWidgets.map(widgetView),
              // Pre-versioning templates have no counter. Their first $inc publishes revision 1.
              version: doc.version ?? 0,
              updatedBy: doc.updatedBy,
              updatedAt: doc.updatedAt.toISOString(),
            },
          };
        }),
      );

      app.put(
        "/api/v1/dice-chat/tables/:tableId/template",
        { bodyLimit: TEMPLATE_WRITE_BODY_LIMIT },
        wrap(async (req: any) => {
          const { tableId } = req.params as { tableId: string };
          const seat = await tables.seats(tableId);
          if (!seat || seat.module !== "dice-chat") {
            throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
          }
          const acc = seat.of(req.user);
          if (!acc.host) throw new ApiError(403, "FORBIDDEN", "仅本桌主持人可修改本桌角色卡样板。");
          if (seat.table.status === "ended") {
            throw new ApiError(409, "TABLE_ENDED", "本桌已结束，不能再修改卡面样板。");
          }
          const body = (req.body ?? {}) as Record<string, unknown>;
          const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
          if (!name) throw new ApiError(400, "INVALID_TEMPLATE", "请填写本桌角色卡样板名称。");
          const description =
            typeof body.description === "string" ? body.description.trim().slice(0, 300) : "";
          const sheetStyle: SheetStyle = body.sheetStyle === "cards" ? "cards" : "paper";
          const backgroundImage = sanitizeBackgroundImage(body.backgroundImage);
          const backgroundMode = sanitizeBackgroundMode(body.backgroundMode);
          const widgetBgColor = sanitizeWidgetBgColor(body.widgetBgColor);
          const widgetOpacity = sanitizeWidgetOpacity(body.widgetOpacity);
          const widgets = sanitizeWidgets(body.widgets ?? []);
          const sourceTemplateId =
            typeof body.sourceTemplateId === "string" && body.sourceTemplateId
              ? body.sourceTemplateId
              : null;
          const now = new Date();
          const updated = await tableTemplatesCol.findOneAndUpdate(
            { _id: tableId },
            {
              $set: {
                sourceTemplateId,
                name,
                description,
                sheetStyle,
                backgroundImage,
                backgroundMode,
                widgetBgColor,
                widgetOpacity,
                widgets,
                updatedBy: req.user.id,
                updatedAt: now,
              },
              $inc: { version: 1 },
            },
            { upsert: true, returnDocument: "after" },
          );
          ctx.tactical?.invalidate(tableId);
          return {
            data: {
              tableId,
              sourceTemplateId,
              name,
              description,
              sheetStyle,
              backgroundImage,
              backgroundMode,
              widgetBgColor,
              widgetOpacity,
              widgets: widgets.map(widgetView),
              version: updated?.version ?? 1,
              updatedBy: req.user.id,
              updatedAt: now.toISOString(),
            },
          };
        }),
      );

      // 2.5 Per-table settings (defaultDie 1..1000)
      app.get(
        "/api/v1/dice-chat/tables/:tableId/settings",
        wrap(async (req: any) => {
          const { tableId } = req.params as { tableId: string };
          const seat = await tables.seats(tableId);
          if (!seat || seat.module !== "dice-chat") {
            throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
          }
          const acc = seat.of(req.user);
          if (!acc.viewer) throw new ApiError(403, "FORBIDDEN", "仅本桌成员与主持可查看桌面设定。");
          const doc = await tableSettingsCol.findOne({ _id: tableId });
          return {
            data: {
              tableId,
              defaultDie: clampDefaultDie(doc?.defaultDie, 100),
              version: doc?.version ?? 0,
              updatedAt: doc?.updatedAt ? doc.updatedAt.toISOString() : null,
            },
          };
        }),
      );

      app.put(
        "/api/v1/dice-chat/tables/:tableId/settings",
        wrap(async (req: any) => {
          const { tableId } = req.params as { tableId: string };
          const seat = await tables.seats(tableId);
          if (!seat || seat.module !== "dice-chat") {
            throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
          }
          const acc = seat.of(req.user);
          if (!acc.host) throw new ApiError(403, "FORBIDDEN", "仅本桌主持人可修改默认骰面。");
          if (seat.table.status === "ended") {
            throw new ApiError(409, "TABLE_ENDED", "本桌已结束，不能再修改桌面设定。");
          }
          const body = (req.body ?? {}) as Record<string, unknown>;
          const rawDie = Number(body.defaultDie);
          if (!Number.isInteger(rawDie) || rawDie < 1 || rawDie > 1000) {
            throw new ApiError(400, "INVALID_DEFAULT_DIE", "默认骰面必须是 1 到 1000 之间的整数。");
          }
          const now = new Date();
          const updated = await tableSettingsCol.findOneAndUpdate(
            { _id: tableId },
            {
              $set: { defaultDie: rawDie, updatedBy: req.user.id, updatedAt: now },
              $inc: { version: 1 },
            },
            { upsert: true, returnDocument: "after" },
          );
          return {
            data: {
              tableId,
              defaultDie: rawDie,
              version: updated?.version ?? 1,
              updatedAt: now.toISOString(),
            },
          };
        }),
      );

      // 3. Per-table custom character sheets
      app.get(
        "/api/v1/dice-chat/tables/:tableId/custom-sheets",
        wrap(async (req: any) => {
          const { tableId } = req.params as { tableId: string };
          const seat = await tables.seats(tableId);
          if (!seat || seat.module !== "dice-chat") {
            throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
          }
          const acc = seat.of(req.user);
          if (!acc.viewer)
            throw new ApiError(403, "FORBIDDEN", "仅本桌成员与主持可查看本桌角色卡。");
          const tpl = await tableTemplatesCol.findOne({ _id: tableId });
          const docs = await customSheetsCol.find({ tableId }).sort({ updatedAt: -1 }).toArray();
          return {
            data: docs.map((d) => projectCustomSheet(d, tpl, req.user.id, acc)),
          };
        }),
      );

      app.put(
        "/api/v1/dice-chat/tables/:tableId/custom-sheets/:ownerId",
        wrap(async (req: any) => {
          const { tableId, ownerId } = req.params as { tableId: string; ownerId: string };
          const seat = await tables.seats(tableId);
          if (!seat || seat.module !== "dice-chat") {
            throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
          }
          const acc = seat.of(req.user);
          const isSelf = ownerId === req.user.id;
          if (!acc.host && !(isSelf && acc.member)) {
            throw new ApiError(
              403,
              "FORBIDDEN",
              "只能编辑自己在本桌的角色卡，或由本桌主持人编辑。",
            );
          }
          if (seat.table.status === "ended") {
            throw new ApiError(409, "TABLE_ENDED", "本桌已结束，角色卡已锁定。");
          }
          const tpl = await tableTemplatesCol.findOne({ _id: tableId });
          if (!tpl) {
            throw new ApiError(409, "NO_TABLE_TEMPLATE", "本桌尚未配置角色卡样板。");
          }
          const body = (req.body ?? {}) as Record<string, unknown>;
          const sheetId = `${tableId}:${ownerId}`;
          const ownerAcc = await ctx.accounts.get(ownerId);
          const ownerName = ownerAcc?.displayName ?? req.user.displayName;
          const incoming =
            body.values && typeof body.values === "object" && !Array.isArray(body.values)
              ? (body.values as Record<string, unknown>)
              : {};

          const now = new Date();
          const setFields: Record<string, unknown> = { updatedAt: now };
          const insertDefaults: Record<string, unknown> = {
            tableId,
            ownerId,
            ownerName,
          };

          if (typeof body.characterName === "string" && body.characterName.trim()) {
            setFields.characterName = body.characterName.trim().slice(0, 80);
          } else {
            insertDefaults.characterName = `${ownerName} 的角色`;
          }

          for (const w of tpl.widgets) {
            if (!Object.hasOwn(incoming, w.key)) continue;
            if (!canViewerSeeWidget(w, { isOwner: isSelf, host: acc.host, secrets: acc.secrets })) {
              continue;
            }
            const canWrite =
              w.edit === "both"
                ? isSelf || acc.host
                : w.edit === "host"
                  ? acc.host
                  : isSelf || acc.host;
            if (!canWrite) continue;
            if (w.kind === "portrait") {
              const val = incoming[w.key];
              const rawVal = typeof val === "string" ? val.trim() : "";
              if (
                rawVal === "" ||
                /^https?:\/\//i.test(rawVal) ||
                /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(rawVal)
              ) {
                setFields[`values.${w.key}`] = rawVal.slice(0, 450_000);
              }
              continue;
            }
            setFields[`values.${w.key}`] = incoming[w.key];
          }

          // Atomic per-field update so concurrent edits by player and host to different fields never clobber each other.
          const updatedDoc = await customSheetsCol.findOneAndUpdate(
            { _id: sheetId },
            {
              $set: setFields,
              $inc: { version: 1 },
              $setOnInsert: insertDefaults,
            },
            { upsert: true, returnDocument: "after" },
          );
          if (!updatedDoc) {
            throw new ApiError(500, "SAVE_FAILED", "保存角色卡失败。");
          }
          ctx.tactical?.invalidate(tableId);
          return { data: projectCustomSheet(updatedDoc, tpl, req.user.id, acc) };
        }),
      );

      app.post(
        "/api/v1/dice-chat/tables/:tableId/custom-sheets/:ownerId/roll",
        wrapInChannel(async (req: any) => {
          const { tableId, ownerId } = req.params as { tableId: string; ownerId: string };
          const seat = await tables.seats(tableId);
          if (!seat || seat.module !== "dice-chat") {
            throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
          }
          const acc = seat.of(req.user);
          const isSelf = ownerId === req.user.id;
          if (!acc.host && !(isSelf && acc.member)) {
            throw new ApiError(403, "FORBIDDEN", "无权使用这张角色卡掷骰。");
          }
          if (seat.table.status !== "active") {
            throw new ApiError(409, "TABLE_NOT_ACTIVE", "请等待主持人开始本桌后再使用角色卡掷骰。");
          }
          const tpl = await tableTemplatesCol.findOne({ _id: tableId });
          if (!tpl) throw new ApiError(409, "NO_TABLE_TEMPLATE", "本桌尚未配置角色卡样板。");
          const body = (req.body ?? {}) as Record<string, unknown>;
          const widgetId = typeof body.widgetId === "string" ? body.widgetId : "";
          const callerScope = { isOwner: isSelf, host: acc.host, secrets: acc.secrets };
          const visibleWidgets = visibleWidgetsFor(tpl.widgets, callerScope);
          const widget = visibleWidgets.find((w) => w.id === widgetId && w.kind === "dice");
          if (!widget) throw new ApiError(404, "WIDGET_NOT_FOUND", "未找到对应的骰点组件。");

          const sheet = await customSheetsCol.findOne({ _id: `${tableId}:${ownerId}` });
          const visibleValues = visibleValuesFor(sheet?.values, visibleWidgets);
          const defaultDie = await getTableDefaultDie(tableId);
          const attrMap = buildAttrMap(visibleWidgets, visibleValues);
          const actorName = sheet?.characterName ?? req.user.displayName;
          const label = widget.label || "快捷掷骰";
          const rawExpr = (widget.expression || `1d${defaultDie}`).trim();

          // Check expression: ra / rc / rah / rch / rb / rp
          const checkSpec = parseCheckExpression(rawExpr, attrMap, label);
          if (checkSpec) {
            if (!Number.isFinite(checkSpec.target)) {
              throw new ApiError(
                400,
                "INVALID_CHECK_TARGET",
                `无法解析判定目标「${checkSpec.label}」，请检查字段键名或填写数值。`,
              );
            }
            const secretRef =
              isSecretVisibility(widget.see) ||
              isSecretVisibility(
                strictestFieldVisibility(checkSpec.referencedKeys, visibleWidgets),
              );
            const vis =
              checkSpec.hidden || body.visibility === "hosts" || secretRef ? "hosts" : "table";
            const res = await executeSingleCheck({
              tableId,
              actorId: req.user.id,
              actorName,
              spec: { ...checkSpec, label: checkSpec.label || label },
              defaultDie,
              visibility: vis,
            });
            if (vis === "table") {
              await postCommittedSystem("quick-check", tableId, `🎲 ${res.line}`);
            } else {
              await postCommittedSystem(
                "quick-check",
                tableId,
                `🎲 ${actorName} 触发了暗骰判定${isSecretVisibility(widget.see) ? "" : `「${label}」`}。`,
              );
            }
            return { data: res.roll };
          }

          // Standard XdN dice expression
          const normalized = normalizeDiceExpr(rawExpr, defaultDie, attrMap);
          const secretRef =
            isSecretVisibility(widget.see) ||
            isSecretVisibility(strictestFieldVisibility(normalized.referencedKeys, visibleWidgets));
          const vis = body.visibility === "hosts" || secretRef ? "hosts" : "table";
          if (normalized.constantTotal !== null) {
            const line = `${actorName} 触发「${label}」（${normalized.displayExpr}）：总计 ${normalized.constantTotal}`;
            const roll = await recordConstantRoll({
              tableId,
              actorId: req.user.id,
              expression: normalized.displayExpr,
              sides: 1,
              total: normalized.constantTotal,
              purpose: line,
              visibility: vis,
            });
            if (vis === "table") {
              await postCommittedSystem("quick-roll-const", tableId, `🎲 ${line}`);
            } else {
              await postCommittedSystem(
                "quick-roll-const",
                tableId,
                `🎲 ${actorName} 触发了暗骰${isSecretVisibility(widget.see) ? "" : `「${label}」`}。`,
              );
            }
            return { data: roll };
          }

          const roll = await rollAndRecord({
            tableId,
            actorId: req.user.id,
            expression: normalized.expression,
            purpose: `${actorName} · ${label}（${normalized.displayExpr}）`,
            visibility: vis,
          });
          if (vis === "table") {
            await postCommittedSystem(
              "quick-roll",
              tableId,
              `🎲 ${actorName} 触发「${label}」（${normalized.displayExpr}）：总计 ${roll.total}`,
            );
          } else {
            await postCommittedSystem(
              "quick-roll",
              tableId,
              `🎲 ${actorName} 触发了暗骰${isSecretVisibility(widget.see) ? "" : `「${label}」`}。`,
            );
          }
          return { data: roll };
        }),
      );

      // 4. Dice! (溯洄骰) slash-command execution inside table chat
      app.post(
        "/api/v1/dice-chat/tables/:tableId/command",
        wrapInChannel(async (req: any) => {
          const { tableId } = req.params as { tableId: string };
          const seat = await tables.seats(tableId);
          if (!seat || seat.module !== "dice-chat") {
            throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
          }
          const acc = seat.of(req.user);
          if (!acc.host && !acc.member) {
            throw new ApiError(403, "FORBIDDEN", "仅本桌主持人或入座玩家可使用骰子指令。");
          }
          if (seat.table.status === "ended") {
            throw new ApiError(409, "TABLE_ENDED", "本桌已结束，不能再执行指令。");
          }
          const body = (req.body ?? {}) as Record<string, unknown>;
          const rawCmd = typeof body.command === "string" ? body.command.trimEnd() : "";
          if (!/^[/.\\]/u.test(rawCmd)) {
            throw new ApiError(400, "INVALID_COMMAND", "指令必须以半角斜杠、点或反斜杠开头。");
          }
          if (body.builtin !== true && (await ctx.diceBridge?.active(tableId))) {
            throw new ApiError(
              409,
              "DICE_BRIDGE_ACTIVE",
              "本桌已启用外部骰娘，请从所选频道发送指令。",
            );
          }

          const stripped = rawCmd.slice(1).trim();
          if (!stripped) {
            return { data: { reply: DICE_HELP_TEXT } };
          }

          const defaultDie = await getTableDefaultDie(tableId);
          const tpl = await tableTemplatesCol.findOne({ _id: tableId });
          const sheetId = `${tableId}:${req.user.id}`;
          const sheet = await customSheetsCol.findOne({ _id: sheetId });
          const actorName = sheet?.characterName || req.user.displayName;
          const callerScope = { isOwner: true, host: acc.host, secrets: acc.secrets };
          const visibleWidgets = visibleWidgetsFor(tpl?.widgets ?? [], callerScope);
          const visibleValues = visibleValuesFor(sheet?.values, visibleWidgets);
          const attrMap = buildAttrMap(visibleWidgets, visibleValues);

          // /help
          if (/^(help|h|\?)$/i.test(stripped)) {
            return {
              data: {
                defaultDie,
                reply: `${DICE_HELP_TEXT}\n当前本桌默认骰面：D${defaultDie}`,
              },
            };
          }

          // /set [1-1000]
          const setMatch = /^set(?:\s+(\S+))?$/i.exec(stripped);
          if (setMatch) {
            const arg = setMatch[1];
            if (!arg) {
              return {
                data: {
                  defaultDie,
                  reply: `当前本桌默认骰面为 D${defaultDie}（合法范围 1–1000）。主持人可输入 /set <面数> 修改。`,
                },
              };
            }
            if (!acc.host) {
              throw new ApiError(403, "FORBIDDEN", "仅本桌主持人可通过 /set 修改默认骰面。");
            }
            const n = Number(arg.replace(/^d/i, ""));
            if (!Number.isInteger(n) || n < 1 || n > 1000) {
              throw new ApiError(
                400,
                "INVALID_DEFAULT_DIE",
                "默认骰面必须是 1 到 1000 之间的整数。",
              );
            }
            const now = new Date();
            const updated = await tableSettingsCol.findOneAndUpdate(
              { _id: tableId },
              {
                $set: { defaultDie: n, updatedBy: req.user.id, updatedAt: now },
                $inc: { version: 1 },
              },
              { upsert: true, returnDocument: "after" },
            );
            await postCommittedSystem(
              "/set",
              tableId,
              `🎲 主持人 ${req.user.displayName} 将本桌默认骰面设为 D${n}。`,
            );
            return {
              data: {
                defaultDie: n,
                defaultDieChanged: true,
                defaultDieVersion: updated?.version ?? 1,
                reply: `已将本桌默认骰面更新为 D${n}。`,
              },
            };
          }

          // /st (inspect or update player's custom sheet attributes)
          const stMatch = /^st(?:\s+(.*))?$/i.exec(stripped);
          if (stMatch) {
            const args = (stMatch[1] ?? "").trim();
            if (!tpl) {
              throw new ApiError(
                409,
                "NO_TABLE_TEMPLATE",
                "本桌尚未配置角色卡样板，无法使用 /st。",
              );
            }
            if (!args || /^show$/i.test(args)) {
              const items: string[] = [];
              for (const w of visibleWidgets) {
                if (w.kind !== "number" && w.kind !== "resource" && w.kind !== "dots") continue;
                const rawV = Object.hasOwn(visibleValues, w.key)
                  ? visibleValues[w.key]
                  : w.defaultValue;
                if (
                  w.kind === "resource" &&
                  rawV &&
                  typeof rawV === "object" &&
                  !Array.isArray(rawV)
                ) {
                  const r = rawV as { current?: unknown; max?: unknown };
                  items.push(`${w.label || w.key}: ${r.current ?? 0}/${r.max ?? 0}`);
                } else {
                  items.push(`${w.label || w.key}: ${rawV ?? 0}`);
                }
              }
              return {
                data: {
                  defaultDie,
                  reply: items.length
                    ? `【${actorName} 的属性】\n${items.join(" · ")}`
                    : "当前角色卡暂无数值/资源属性。",
                },
              };
            }

            // Parse tokens like `力量:65`, `hp-3`, `san+1d6`, `str=70`, `str:str+10`, `dex:str+5`.
            // Validate target widgets and permissions up front, then evaluate expressions and draft
            // dice sequentially inside the optimistic CAS loop on the exact winning sheet state so:
            //   1. Earlier updates in the same /st command (e.g. `/st cnt:1 hp:{cnt}d2`) govern later rolls.
            //   2. Rolled numbers are passed as protected numeric literals (never re-matched as field keys).
            //   3. Drafted rolls commit atomically with the sheet via `_pendingDice` + `settleCommitted`.
            const tokens = args.split(/\s+/);
            type ParsedStOp = {
              token: string;
              widget: CustomWidget;
              opKind: "set" | "add" | "sub";
              rhsRaw: string;
              targetVis: FieldVisibility;
            };
            const parsedOps: ParsedStOp[] = [];
            for (const token of tokens) {
              const setPair = /^([^:：=+-]+)[:：=](.+)$/.exec(token);
              const deltaPair = !setPair ? /^([^:：=+-]+)([+-])(.+)$/.exec(token) : null;
              const rawName = (setPair?.[1] ?? deltaPair?.[1] ?? "").trim().toLowerCase();
              if (!rawName) continue;
              const entry = attrMap.get(rawName);
              const widget = entry
                ? visibleWidgets.find((w) => w.key === entry.key)
                : visibleWidgets.find(
                    (w) =>
                      w.key.toLowerCase() === rawName ||
                      (w.label && w.label.trim().toLowerCase() === rawName),
                  );
              if (!widget) {
                throw new ApiError(400, "ATTR_NOT_FOUND", `角色卡上未找到属性「${rawName}」。`);
              }
              if (widget.edit === "host" && !acc.host) {
                throw new ApiError(
                  403,
                  "FORBIDDEN",
                  `属性「${widget.label || widget.key}」仅主持人可修改。`,
                );
              }
              const rhsRaw = (setPair?.[2] ?? deltaPair?.[3] ?? "").trim();
              if (!rhsRaw || /[\uE000-\uE003]/.test(rhsRaw)) {
                throw new ApiError(400, "INVALID_ST", `无法解析属性数值「${token}」。`);
              }
              parsedOps.push({
                token,
                widget,
                opKind: setPair ? "set" : deltaPair![2] === "+" ? "add" : "sub",
                rhsRaw,
                targetVis: widget.see ?? "all",
              });
            }
            if (!parsedOps.length) {
              throw new ApiError(400, "INVALID_ST", "用法示例：/st show 或 /st 力量:65 hp-3");
            }

            // Scan left-to-right matching EITHER a complete dice term (group 1, including
            // dynamic `{attr}` count/sides/keep such as `1d{sides}`, `{cnt}d6`, `{cnt}d{sides}`)
            // OR a standalone `{field}` reference (skipped verbatim so field names like `{d6}`
            // or `{2d6}` are never mistaken for dice rolls).
            const stTokenRe =
              /(?<![a-zA-Z0-9_\u4e00-\u9fa5}])(?:((?:\d+|\{[^}]+\})?d(?:\d+|\{[^}]+\})?(?:(?:kh|kl|k|q)(?:\d+|\{[^}]+\}))?)(?![a-zA-Z0-9_\u4e00-\u9fa5{])|\{[^}]+\})/gi;

            let finalAllChanges: string[] = [];
            let finalPublicChanges: string[] = [];
            let committedHasPendingDice = false;
            let committed = false;
            for (let attempt = 0; attempt < 16; attempt++) {
              const latestDoc = await customSheetsCol.findOne({ _id: sheetId });
              const workingValues: Record<string, unknown> = { ...(latestDoc?.values ?? {}) };
              const attemptDiceBatch = dice.batch();
              const draftStRoll = (
                expression: string,
                purpose: string,
                visibility: "table" | "hosts",
              ) => {
                try {
                  return attemptDiceBatch.roll({
                    tableId,
                    actorId: req.user.id,
                    expression,
                    purpose,
                    visibility,
                  });
                } catch (err) {
                  throw new ApiError(400, "INVALID_DICE_EXPRESSION", (err as Error).message);
                }
              };
              const now = new Date();
              const setFields: Record<string, unknown> = { updatedAt: now };
              const allChanges: string[] = [];
              const publicChanges: string[] = [];

              for (const op of parsedOps) {
                const latestVisValues = visibleValuesFor(workingValues, visibleWidgets);
                const latestAttrMap = buildAttrMap(visibleWidgets, latestVisValues);
                const rhsRefs = new Set<string>();
                const directArith = evalArithmetic(op.rhsRaw, latestAttrMap, rhsRefs);
                let normForCheck: ReturnType<typeof normalizeDiceExpr> | null = null;
                if (directArith === null && /d/i.test(op.rhsRaw)) {
                  normForCheck = normalizeDiceExpr(op.rhsRaw, defaultDie, latestAttrMap);
                  for (const rk of normForCheck.referencedKeys) rhsRefs.add(rk);
                }
                const inputVis: FieldVisibility = strictestFieldVisibility(rhsRefs, visibleWidgets);
                if (fieldVisRank(inputVis) > fieldVisRank(op.targetVis)) {
                  throw new ApiError(
                    403,
                    "SECRET_FIELD_FLOW",
                    `不能将私密或仅主持可见字段的派生结果写入更公开的属性「${op.widget.label || op.widget.key}」。`,
                  );
                }

                let rhsVal: number;
                if (directArith !== null) {
                  rhsVal = directArith;
                } else {
                  if (!normForCheck) {
                    throw new ApiError(400, "INVALID_ST", `无法解析属性数值「${op.token}」。`);
                  }
                  const rollVis: "table" | "hosts" =
                    isSecretVisibility(op.targetVis) || isSecretVisibility(inputVis)
                      ? "hosts"
                      : "table";
                  const matches = Array.from(op.rhsRaw.matchAll(stTokenRe));
                  const hasDiceTerm = matches.some((m) => m[1] !== undefined);
                  if (hasDiceTerm) {
                    const rolledLiterals: number[] = [];
                    let rebuilt = "";
                    let lastIdx = 0;
                    for (const m of matches) {
                      const idx = m.index ?? 0;
                      rebuilt += op.rhsRaw.slice(lastIdx, idx);
                      if (m[1] === undefined) {
                        rebuilt += m[0];
                        lastIdx = idx + m[0].length;
                        continue;
                      }
                      const termNorm = normalizeDiceExpr(m[1], defaultDie, latestAttrMap);
                      let rolledVal: number;
                      if (termNorm.constantTotal !== null) {
                        rolledVal = termNorm.constantTotal;
                      } else if (seat.table.status === "active") {
                        const r = draftStRoll(
                          termNorm.expression,
                          `${actorName} · /st ${op.token}`,
                          rollVis,
                        );
                        rolledVal = r.total;
                      } else {
                        throw new ApiError(
                          409,
                          "TABLE_NOT_ACTIVE",
                          "本桌尚未开始，不能在 /st 中掷骰。",
                        );
                      }
                      const litIdx = rolledLiterals.length;
                      rolledLiterals.push(rolledVal);
                      rebuilt += `\uE002${litIdx}\uE003`;
                      lastIdx = idx + m[0].length;
                    }
                    rebuilt += op.rhsRaw.slice(lastIdx);
                    const evaluated = evalArithmetic(
                      rebuilt,
                      latestAttrMap,
                      undefined,
                      rolledLiterals,
                    );
                    if (evaluated === null) {
                      throw new ApiError(400, "INVALID_ST", `无法解析属性数值「${op.token}」。`);
                    }
                    rhsVal = evaluated;
                  } else if (normForCheck.constantTotal !== null) {
                    rhsVal = normForCheck.constantTotal;
                  } else if (seat.table.status === "active") {
                    const r = draftStRoll(
                      normForCheck.expression,
                      `${actorName} · /st ${op.token}`,
                      rollVis,
                    );
                    rhsVal = r.total;
                  } else {
                    throw new ApiError(
                      409,
                      "TABLE_NOT_ACTIVE",
                      "本桌尚未开始，不能在 /st 中掷骰。",
                    );
                  }
                }

                const curVal = extractNumericFieldVal(
                  workingValues[op.widget.key],
                  op.widget.defaultValue,
                );
                const updatedNum =
                  op.opKind === "set"
                    ? rhsVal
                    : op.opKind === "add"
                      ? curVal + rhsVal
                      : curVal - rhsVal;
                if (op.widget.kind === "resource") {
                  const prevRaw = workingValues[op.widget.key];
                  const prevObj =
                    prevRaw && typeof prevRaw === "object" && !Array.isArray(prevRaw)
                      ? (prevRaw as { current?: number; max?: number })
                      : ((op.widget.defaultValue as { current?: number; max?: number }) ?? {
                          current: curVal,
                          max: Math.max(curVal, updatedNum, 10),
                        });
                  workingValues[op.widget.key] = { ...prevObj, current: updatedNum };
                } else {
                  workingValues[op.widget.key] = updatedNum;
                }
                setFields[`values.${op.widget.key}`] = workingValues[op.widget.key];
                const changeText = `${op.widget.label || op.widget.key}：${curVal} → ${updatedNum}`;
                allChanges.push(changeText);
                if (!isSecretVisibility(op.targetVis) && !isSecretVisibility(inputVis)) {
                  publicChanges.push(changeText);
                }
              }

              if (latestDoc) {
                const verFilter =
                  latestDoc.version === undefined
                    ? { version: { $exists: false } }
                    : { version: latestDoc.version };
                const updateDoc: Record<string, unknown> = {
                  $set: setFields,
                  $inc: { version: 1 },
                };
                if (attemptDiceBatch.drafts.length) {
                  updateDoc.$push = { _pendingDice: { $each: attemptDiceBatch.drafts } };
                }
                const res = await customSheetsCol.updateOne(
                  { _id: sheetId, ...verFilter },
                  updateDoc,
                );
                if (res.modifiedCount === 1) {
                  finalAllChanges = allChanges;
                  finalPublicChanges = publicChanges;
                  committedHasPendingDice = attemptDiceBatch.drafts.length > 0;
                  committed = true;
                  break;
                }
              } else {
                try {
                  await customSheetsCol.insertOne({
                    _id: sheetId,
                    tableId,
                    ownerId: req.user.id,
                    ownerName: req.user.displayName,
                    characterName: actorName,
                    values: workingValues,
                    version: 1,
                    updatedAt: now,
                    ...(attemptDiceBatch.drafts.length
                      ? { _pendingDice: attemptDiceBatch.drafts }
                      : {}),
                  });
                  finalAllChanges = allChanges;
                  finalPublicChanges = publicChanges;
                  committedHasPendingDice = attemptDiceBatch.drafts.length > 0;
                  committed = true;
                  break;
                } catch (err) {
                  if ((err as { code?: number }).code !== 11000) throw err;
                }
              }
            }
            if (!committed) {
              throw new ApiError(409, "CONCURRENT_MODIFICATION", "角色卡并发更新冲突，请重试。");
            }
            ctx.tactical?.invalidate(tableId);
            if (committedHasPendingDice) {
              await dice.settleCommitted(customSheetsCol, sheetId);
            }
            if (finalPublicChanges.length) {
              await postCommittedSystem(
                "/st",
                tableId,
                `📝 ${actorName} 更新属性：${finalPublicChanges.join("，")}`,
              );
            }
            return {
              data: {
                defaultDie,
                sheetUpdated: true,
                reply: `已更新属性：${finalAllChanges.join("，")}`,
              },
            };
          }

          // All rolling commands below require an active table
          if (seat.table.status !== "active") {
            throw new ApiError(
              409,
              "TABLE_NOT_ACTIVE",
              "本桌尚未开始，请等待主持人点击「开始本桌」后再使用掷骰指令。",
            );
          }

          // /sc <successLoss>/<failLoss> [sanValue]
          const scMatch = /^sc\s+([^\s/]+)\/([^\s]+)(?:\s+(\S+))?$/i.exec(stripped);
          if (scMatch) {
            const sucLossRaw = scMatch[1];
            const failLossRaw = scMatch[2];
            const explicitSan = scMatch[3];
            const sanEntry =
              attrMap.get("san") ??
              attrMap.get("理智") ??
              attrMap.get("理智值") ??
              attrMap.get("san值");
            const scRefs = new Set<string>();
            const currentSan =
              explicitSan !== undefined
                ? evalArithmetic(explicitSan, attrMap, scRefs)
                : (sanEntry?.value ?? null);
            if (explicitSan === undefined && sanEntry) {
              scRefs.add(sanEntry.key);
            }
            if (currentSan === null) {
              throw new ApiError(
                400,
                "INVALID_SC",
                "未在角色卡中找到 SAN/理智 属性，请指定当前值，例如 /sc 0/1d6 65",
              );
            }
            // Collect ALL input dependencies from BOTH loss branches before rolling so visibility is complete
            for (const branchRaw of [sucLossRaw, failLossRaw]) {
              const branchVal = evalArithmetic(branchRaw, attrMap, scRefs);
              if (branchVal === null) {
                const branchNorm = normalizeDiceExpr(branchRaw, defaultDie, attrMap);
                for (const rk of branchNorm.referencedKeys) scRefs.add(rk);
              }
            }
            const inputVis = strictestFieldVisibility(scRefs, visibleWidgets);
            const scVis: "table" | "hosts" =
              isSecretVisibility(inputVis) || isSecretVisibility(sanEntry?.see) ? "hosts" : "table";

            const checkRes = await executeSingleCheck({
              tableId,
              actorId: req.user.id,
              actorName,
              spec: {
                cmd: "ra",
                hidden: false,
                rounds: 1,
                difficulty: "normal",
                label: "理智检定",
                target: currentSan,
                reason: `${sucLossRaw}/${failLossRaw}`,
                referencedKeys: Array.from(scRefs),
              },
              defaultDie,
              visibility: scVis,
            });
            const lossExprRaw = checkRes.success ? sucLossRaw : failLossRaw;
            let lossVal = evalArithmetic(lossExprRaw, attrMap);
            const rollsOut: unknown[] = [checkRes.roll];
            if (lossVal === null) {
              const normLoss = normalizeDiceExpr(lossExprRaw, defaultDie, attrMap);
              if (normLoss.constantTotal !== null) {
                lossVal = normLoss.constantTotal;
              } else {
                const lr = await rollAndRecord({
                  tableId,
                  actorId: req.user.id,
                  expression: normLoss.expression,
                  purpose: `${actorName} · 理智损失（${normLoss.displayExpr}）`,
                  visibility: scVis,
                });
                lossVal = lr.total;
                rollsOut.push(lr);
              }
            }
            lossVal = Math.max(0, lossVal);
            let appliedFromSan = currentSan;
            let appliedToSan = Math.max(0, currentSan - lossVal);
            let sheetUpdated = false;
            let secretFlowSkippedWrite = false;
            if (sanEntry && tpl) {
              const sanWidget = visibleWidgets.find((w) => w.key === sanEntry.key);
              if (sanWidget && (sanWidget.edit !== "host" || acc.host)) {
                if (fieldVisRank(inputVis) > fieldVisRank(sanWidget.see)) {
                  // Prevent secret-derived values from being written into a more-public SAN field
                  secretFlowSkippedWrite = true;
                } else {
                  let committed = false;
                  for (let attempt = 0; attempt < 16; attempt++) {
                    const latestDoc = await customSheetsCol.findOne({ _id: sheetId });
                    const latestSan = extractNumericFieldVal(
                      latestDoc?.values?.[sanWidget.key],
                      sanWidget.defaultValue ?? currentSan,
                    );
                    const nextSan = Math.max(0, latestSan - lossVal);
                    let nextSanValue: unknown = nextSan;
                    if (sanWidget.kind === "resource") {
                      const prevRaw = latestDoc?.values?.[sanWidget.key];
                      const prevObj =
                        prevRaw && typeof prevRaw === "object" && !Array.isArray(prevRaw)
                          ? (prevRaw as { current?: number; max?: number })
                          : { current: latestSan, max: Math.max(latestSan, 99) };
                      nextSanValue = { ...prevObj, current: nextSan };
                    }
                    const now = new Date();
                    if (latestDoc) {
                      const verFilter =
                        latestDoc.version === undefined
                          ? { version: { $exists: false } }
                          : { version: latestDoc.version };
                      const res = await customSheetsCol.updateOne(
                        { _id: sheetId, ...verFilter },
                        {
                          $set: {
                            [`values.${sanWidget.key}`]: nextSanValue,
                            updatedAt: now,
                          },
                          $inc: { version: 1 },
                        },
                      );
                      if (res.modifiedCount === 1) {
                        appliedFromSan = latestSan;
                        appliedToSan = nextSan;
                        committed = true;
                        break;
                      }
                    } else {
                      try {
                        await customSheetsCol.insertOne({
                          _id: sheetId,
                          tableId,
                          ownerId: req.user.id,
                          ownerName: req.user.displayName,
                          characterName: actorName,
                          values: { [sanWidget.key]: nextSanValue },
                          version: 1,
                          updatedAt: now,
                        });
                        appliedFromSan = latestSan;
                        appliedToSan = nextSan;
                        committed = true;
                        break;
                      } catch (err) {
                        if ((err as { code?: number }).code !== 11000) throw err;
                      }
                    }
                  }
                  if (!committed) {
                    throw new ApiError(
                      409,
                      "CONCURRENT_MODIFICATION",
                      "角色卡理智并发更新冲突，请重试。",
                    );
                  }
                  ctx.tactical?.invalidate(tableId);
                  sheetUpdated = true;
                }
              }
            }
            const scSummary =
              `🧠 ${checkRes.line} → 理智损失 ${lossVal}（${appliedFromSan} → ${appliedToSan}）` +
              (secretFlowSkippedWrite ? "（因引用私密字段，未回写公开理智栏）" : "");
            if (scVis === "table") {
              await postCommittedSystem("/sc", tableId, scSummary);
            } else {
              await postCommittedSystem("/sc", tableId, `🧠 ${actorName} 进行了暗理智检定。`);
            }
            return {
              data: {
                defaultDie,
                rolls: rollsOut,
                sheetUpdated,
                reply: scVis === "hosts" ? scSummary : undefined,
              },
            };
          }

          // /ra, /rc, /rah, /rch, /rb, /rp, /rbh, /rph
          const checkSpec = parseCheckExpression(stripped, attrMap);
          if (checkSpec) {
            if (!Number.isFinite(checkSpec.target)) {
              throw new ApiError(
                400,
                "INVALID_CHECK_TARGET",
                `未找到属性「${checkSpec.label}」，请先在角色卡中填写该字段，或直接写目标值（如 /ra 60）。`,
              );
            }
            const secretRef = isSecretVisibility(
              strictestFieldVisibility(checkSpec.referencedKeys, visibleWidgets),
            );
            const vis = checkSpec.hidden || secretRef ? "hosts" : "table";
            const rollsOut: unknown[] = [];
            const lines: string[] = [];
            for (let i = 0; i < checkSpec.rounds; i++) {
              const res = await executeSingleCheck({
                tableId,
                actorId: req.user.id,
                actorName,
                spec: checkSpec,
                defaultDie,
                visibility: vis,
              });
              rollsOut.push(res.roll);
              lines.push(checkSpec.rounds > 1 ? `第${i + 1}轮：${res.line}` : res.line);
            }
            if (vis === "table") {
              await postCommittedSystem("/ra", tableId, lines.map((l) => `🎲 ${l}`).join("\n"));
            } else {
              await postCommittedSystem(
                "/ra",
                tableId,
                `🎲 ${actorName} 进行了暗骰判定${checkSpec.rounds > 1 ? `（${checkSpec.rounds} 轮）` : ""}。`,
              );
            }
            return {
              data: {
                defaultDie,
                rolls: rollsOut,
                reply:
                  vis === "hosts"
                    ? `【暗骰结果，仅本人与主持可见】\n${lines.join("\n")}`
                    : undefined,
              },
            };
          }

          // /r, /rd, /rh, /rhd [rounds#][expr] [reason]
          const rollMatch = /^(rhd|rh|rd|r)(?:\s+(.*))?$/i.exec(stripped);
          if (rollMatch) {
            const cmd = rollMatch[1].toLowerCase();
            const hidden = cmd === "rh" || cmd === "rhd";
            let rest = (rollMatch[2] ?? "").trim();

            let rounds = 1;
            const rPrefix = /^(\d+)#\s*(.*)$/.exec(rest);
            if (rPrefix) {
              rounds = Math.max(1, Math.min(10, Number(rPrefix[1])));
              rest = rPrefix[2].trim();
            }

            let rawExpr = `1d${defaultDie}`;
            let reason = "";
            const explicitExpr =
              typeof body.expression === "string" && body.expression.trim()
                ? body.expression.trim()
                : "";
            const explicitPurpose = typeof body.purpose === "string" ? body.purpose.trim() : "";
            if (explicitExpr) {
              rawExpr = explicitExpr;
              reason = explicitPurpose;
            } else if (rest) {
              const parts = rest.split(/\s+/);
              const first = parts[0];
              if (/[dD0-9{+-]/.test(first) || attrMap.has(first.toLowerCase())) {
                // Keep spaced dice/arithmetic continuations (e.g. `1d1 + 1d6 备注`) glued together.
                let idx = 1;
                let exprBuf = first;
                while (idx < parts.length) {
                  const tok = parts[idx];
                  if (/^[+-]$/.test(tok) && idx + 1 < parts.length) {
                    const nextTok = parts[idx + 1];
                    if (
                      /^[0-9dDkhqlKHQL{}+-]+$/.test(nextTok) ||
                      attrMap.has(nextTok.toLowerCase())
                    ) {
                      exprBuf += tok + nextTok;
                      idx += 2;
                      continue;
                    }
                  } else if (/^[+-](?:[0-9dDkhqlKHQL{}]+)$/.test(tok)) {
                    exprBuf += tok;
                    idx += 1;
                    continue;
                  }
                  break;
                }
                rawExpr = exprBuf;
                reason = parts.slice(idx).join(" ");
              } else {
                reason = rest;
              }
            }

            const normalized = normalizeDiceExpr(rawExpr, defaultDie, attrMap);
            const secretRef = isSecretVisibility(
              strictestFieldVisibility(normalized.referencedKeys, visibleWidgets),
            );
            const requestedVis =
              body.visibility === "private" ||
              body.visibility === "hosts" ||
              body.visibility === "table"
                ? body.visibility
                : null;
            const vis: "table" | "hosts" | "private" =
              requestedVis === "private"
                ? "private"
                : hidden || secretRef || requestedVis === "hosts"
                  ? "hosts"
                  : "table";
            const rollsOut: unknown[] = [];
            const lines: string[] = [];
            const reasonTag = reason ? `「${reason}」` : "";

            for (let i = 0; i < rounds; i++) {
              if (normalized.constantTotal !== null) {
                const line = `${actorName} 掷骰${reasonTag}（${normalized.displayExpr}）= ${normalized.constantTotal}`;
                const recordedConst = await recordConstantRoll({
                  tableId,
                  actorId: req.user.id,
                  expression: normalized.displayExpr,
                  sides: 1,
                  total: normalized.constantTotal,
                  purpose: `${actorName} · ${reason || "掷骰"}（${normalized.displayExpr}）`,
                  visibility: vis,
                });
                rollsOut.push(recordedConst);
                lines.push(rounds > 1 ? `第${i + 1}次：${line}` : line);
              } else {
                const rolled = await rollAndRecord({
                  tableId,
                  actorId: req.user.id,
                  expression: normalized.expression,
                  purpose: `${actorName} · ${reason || "掷骰"}（${normalized.displayExpr}）`,
                  visibility: vis,
                });
                rollsOut.push(rolled);
                const line = `${actorName} 掷骰${reasonTag}（${normalized.displayExpr}）= ${rolled.total}`;
                lines.push(rounds > 1 ? `第${i + 1}次：${line}` : line);
              }
            }

            if (vis === "hosts") {
              await postCommittedSystem(
                "/r",
                tableId,
                `🎲 ${actorName} 进行了暗骰${reasonTag}${rounds > 1 ? `（${rounds} 次）` : ""}。`,
              );
            } else if (vis === "table" && rounds > 1) {
              await postCommittedSystem("/r", tableId, lines.map((l) => `🎲 ${l}`).join("\n"));
            }

            return {
              data: {
                defaultDie,
                rolls: rollsOut,
                reply:
                  vis === "private"
                    ? `【私密掷骰，仅本人可见】\n${lines.join("\n")}`
                    : vis === "hosts"
                      ? `【暗骰结果，仅本人与主持可见】\n${lines.join("\n")}`
                      : undefined,
              },
            };
          }

          throw new ApiError(
            400,
            "UNKNOWN_COMMAND",
            `未识别的指令「/${stripped.split(/\s+/)[0]}」，可输入 /help 查看可用指令。`,
          );
        }),
      );

      return {
        chat: ctx.chat,
        sheets: ctx.sheets,
        async cards(table) {
          const [tpl, docs] = await Promise.all([
            tableTemplatesCol.findOne({ _id: table.id }),
            customSheetsCol
              .find({ tableId: table.id, ownerId: { $in: table.participantIds } })
              .toArray(),
          ]);
          const cards: TacticalCard[] = [];
          if (tpl)
            for (const doc of docs) {
              const values = new Map<string, { current: number; max: number }>();
              const card: TacticalCard = {
                id: `player:${doc.ownerId}`,
                owner: doc.ownerId,
                name: doc.characterName,
                bars: [],
              };
              for (const w of tpl.widgets) {
                if (w.kind === "list" && w.see !== "hosts") {
                  const list = projectWidgetValue(w, doc.values[w.key] ?? w.defaultValue);
                  if (Array.isArray(list))
                    for (const row of list) {
                      const title = String(row[w.columns?.[0] ?? "名称"] ?? "").trim();
                      if (title && title.length <= 40) (card.equipment ??= []).push(title);
                    }
                }
                if (!["number", "resource", "dots"].includes(w.kind)) continue;
                const raw = projectWidgetValue(w, doc.values[w.key] ?? w.defaultValue);
                const v =
                  typeof raw === "object" && raw !== null
                    ? (raw as { current: number; max: number })
                    : { current: Number(raw ?? 0), max: w.max ?? 0 };
                if (!Number.isFinite(v.current) || !Number.isFinite(v.max)) continue;
                if (w.see === "all") values.set(w.key, v);
                if (w.tactical?.bar)
                  card.bars!.push({
                    name: w.label || w.key,
                    field: w.key,
                    resource: w.kind === "resource",
                    current: v.current,
                    max: v.max,
                    see: w.see ?? "all",
                    color: w.color ?? "red",
                  });
                if (
                  w.tactical?.downAt !== undefined &&
                  w.see === "all" &&
                  v.current <= w.tactical.downAt
                )
                  card.down = true;
              }
              for (const key of ["movement", "vision"] as const) {
                const expr = tpl.widgets.find((w) => w.tactical?.[key])?.tactical?.[key];
                if (expr)
                  try {
                    card[key] = Math.max(
                      0,
                      Math.floor(tacticalNumber(expr, (k, part) => values.get(k)?.[part] ?? NaN)),
                    );
                  } catch {
                    card[key] = 0;
                  }
              }
              cards.push(card);
            }
          for (const player of table.participantIds)
            if (!cards.some((c) => c.owner === player))
              cards.push({
                id: `player:${player}`,
                owner: player,
                name: (await ctx.accounts.get(player))?.displayName ?? "玩家",
              });
          for (const seat of [...table.seats, ...table.npcs]) {
            const sheet = await ctx.sheets.get(seat.sheetId);
            if (!sheet) continue;
            const npc = table.npcs.includes(seat);
            if (!npc && docs.some((d) => d.ownerId === seat.userId)) continue;
            if (!npc) {
              const previous = cards.findIndex((c) => c.owner === seat.userId);
              if (previous < 0) continue;
              cards.splice(previous, 1);
            }
            cards.push({
              id: npc ? `npc:${sheet.id}` : `player:${seat.userId}`,
              name: sheet.name,
              owner: npc ? undefined : seat.userId,
            });
          }
          return cards;
        },
      };
    },
  });
}

export default createDiceChatModule({
  seats: Number(process.env.DICE_CHAT_SEATS) || defaultSeats,
});

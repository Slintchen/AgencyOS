import { randomInt } from "node:crypto";

export type AttrEntry = {
  key: string;
  label: string;
  value: number;
  isResource: boolean;
};

export type AttrMap = Map<string, AttrEntry>;

export type WidgetLike = {
  id: string;
  key: string;
  kind: string;
  label: string;
  defaultValue?: unknown;
  min?: number | null;
};

export type CheckOutcome = {
  tier: "大成功" | "极难成功" | "困难成功" | "成功" | "失败" | "大失败";
  success: boolean;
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

/** Build a lookup map indexed by lowercase field key AND lowercase field label. */
export function buildAttrMap(
  widgets: readonly WidgetLike[],
  values: Record<string, unknown>,
): AttrMap {
  const map: AttrMap = new Map();
  for (const w of widgets) {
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
    const raw = Object.hasOwn(values, w.key) ? values[w.key] : w.defaultValue;
    const num = extractNumericValue(raw);
    if (num === null) continue;
    const entry: AttrEntry = {
      key: w.key,
      label: w.label || w.key,
      value: num,
      isResource: w.kind === "resource",
    };
    map.set(w.key.toLowerCase(), entry);
    if (w.label && w.label.trim()) {
      const lbl = w.label.trim().toLowerCase();
      if (!map.has(lbl)) map.set(lbl, entry);
      // Also index short prefix before space/slash (e.g. "生命值 HP" -> "生命值", "hp")
      for (const token of lbl.split(/[\s/／()（）]+/).filter((t) => t.length >= 2)) {
        if (!map.has(token)) map.set(token, entry);
      }
    }
  }
  // Fallback for values present even without matching widget
  for (const [k, v] of Object.entries(values)) {
    const kl = k.toLowerCase();
    if (map.has(kl)) continue;
    const num = extractNumericValue(v);
    if (num !== null) {
      map.set(kl, { key: k, label: k, value: num, isResource: false });
    }
  }
  return map;
}

/** Resolve `{key}` placeholders using sheet attributes (falling back to 0 when missing). */
export function interpolateBraces(input: string, attrMap: AttrMap): string {
  return input.replace(/\{([^{}]+)\}/g, (_m, rawName: string) => {
    const entry = attrMap.get(rawName.trim().toLowerCase());
    return String(entry ? entry.value : 0);
  });
}

/**
 * Safely evaluate a simple arithmetic expression with integers, `+ - * / ()`, and attribute names.
 * Returns null if the expression contains non-arithmetic tokens.
 */
export function evalArithmetic(expr: string, attrMap: AttrMap): number | null {
  let resolved = interpolateBraces(expr.trim(), attrMap);
  if (!resolved) return null;

  // Replace known attribute identifiers (longest first so "生命值" beats "生命")
  const keys = Array.from(attrMap.keys()).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    if (!k) continue;
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(
      `(?<![a-zA-Z0-9_\\u4e00-\\u9fa5])${escaped}(?![a-zA-Z0-9_\\u4e00-\\u9fa5])`,
      "gi",
    );
    resolved = resolved.replace(re, String(attrMap.get(k)!.value));
  }

  const compact = resolved.replace(/\s+/g, "");
  if (!/^[0-9+\-*/().]+$/.test(compact)) return null;

  // Recursive descent parser for + - * / ()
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
 * Also reports whether the expression simplifies to a pure constant (e.g. `1d1` or `1d1+5`).
 */
export function normalizeDiceExpr(
  raw: string,
  defaultDie: number,
  attrMap: AttrMap,
): { expression: string; constantTotal: number | null; displayExpr: string } {
  let s = interpolateBraces(raw.trim(), attrMap);
  if (!s) s = `1d${defaultDie}`;

  // Substitute bare attribute names that aren't immediately adjacent to `d` dice syntax
  const keys = Array.from(attrMap.keys()).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    if (!k || /^[dkhlpq]+$/i.test(k)) continue;
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(
      `(?<![a-zA-Z0-9_\\u4e00-\\u9fa5])${escaped}(?![a-zA-Z0-9_\\u4e00-\\u9fa5])`,
      "gi",
    );
    s = s.replace(re, String(attrMap.get(k)!.value));
  }

  s = s.replace(/\s+/g, "").toLowerCase();
  // Replace bare `d` (not followed by digits) with `d<defaultDie>`
  s = s.replace(/d(?![0-9])/g, `d${defaultDie}`);
  // Convert Dice! shorthand: `kN` -> `khN`, `qN` -> `klN`
  s = s.replace(/(\d*d\d+)k(\d+)/g, "$1kh$2");
  s = s.replace(/(\d*d\d+)q(\d+)/g, "$1kl$2");
  // Prefix missing die count (`d20` -> `1d20`, `+d6` -> `+1d6`)
  s = s.replace(/(^|[+-])d(\d+)/g, "$11d$2");
  // Fold double signs (`+-` -> `-`, `--` -> `+`, `++` -> `+`)
  s = s.replace(/\+-/g, "-").replace(/--/g, "+").replace(/\+\+/g, "+");

  const displayExpr = s;

  // Handle `Xd1` (1-sided dice) since platform engine enforces minSides = 2.
  // Replace `Xd1(khK|klK)?` with constant kept count (each d1 always rolls 1!).
  const folded = s.replace(/(\d+)d1(?:(?:kh|kl)(\d+))?/g, (_m, cStr: string, kStr?: string) => {
    const count = Math.max(1, Math.min(100, Number(cStr)));
    const kept = kStr ? Math.max(1, Math.min(count, Number(kStr))) : count;
    return String(kept);
  });

  if (!folded.includes("d")) {
    const val = evalArithmetic(folded, new Map());
    if (val !== null) {
      return { expression: folded, constantTotal: val, displayExpr };
    }
  }

  return { expression: folded, constantTotal: null, displayExpr };
}

/** Judge a check roll against a target value using the table's defaultDie. */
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
  // Generic 1dN check (e.g. d20, d10, d6, d1000)
  if (rollVal === 1 && target >= 1) return { tier: "大成功", success: true };
  if (rollVal === defaultDie && target < defaultDie) return { tier: "大失败", success: false };
  if (rollVal <= target) return { tier: "成功", success: true };
  return { tier: "失败", success: false };
}

/**
 * Parse a `ra` / `rc` / `rah` / `rch` / `rb` / `rp` check expression (used by both quick-dice widgets
 * and `/` chat commands). Returns null if the expression is a regular dice formula like `1d20+3`.
 */
export type ParsedCheckSpec = {
  cmd: "ra" | "rc" | "rb" | "rp";
  hidden: boolean;
  rounds: number;
  bonusPenalty?: { kind: "b" | "p"; count: number };
  difficulty: "normal" | "hard" | "extreme";
  label: string;
  target: number;
  reason: string;
};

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

  // Optional `3#...` round prefix
  const roundMatch = /^(\d+)#\s*(.*)$/.exec(rest);
  if (roundMatch) {
    rounds = Math.max(1, Math.min(10, Number(roundMatch[1])));
    rest = roundMatch[2].trim();
  }

  // Optional inline bonus/penalty prefix like `b1 ...`, `p2 ...`, `2b ...`, `p ...`
  if (!bonusPenalty) {
    const bpMatch = /^(?:([bp])(\d*)|(\d+)([bp]))\s+(.*)$/i.exec(rest);
    if (bpMatch) {
      const kind = (bpMatch[1] || bpMatch[4]).toLowerCase() as "b" | "p";
      const count = Math.max(1, Math.min(5, Number(bpMatch[2] || bpMatch[3] || "1")));
      bonusPenalty = { kind, count };
      rest = bpMatch[5].trim();
    }
  }

  // Optional difficulty prefix (`困难` / `极难`)
  let difficulty: "normal" | "hard" | "extreme" = "normal";
  if (rest.startsWith("困难")) {
    difficulty = "hard";
    rest = rest.slice(2).trim();
  } else if (rest.startsWith("极难")) {
    difficulty = "extreme";
    rest = rest.slice(2).trim();
  }

  // Split remaining tokens to find attribute / numeric target / reason.
  // Supports:
  //   "60" | "{str}" | "{str}+10" | "力量" | "力量 65" | "力量+10 搬巨石" | "60 侦查"
  const tokens = rest ? rest.split(/\s+/) : [];
  let label = fallbackLabel;
  let target: number | null = null;
  let reason = "";

  if (tokens.length === 0) {
    return null;
  }

  // Try token[0] as arithmetic/attribute expression first
  const firstVal = evalArithmetic(tokens[0], attrMap);
  if (firstVal !== null) {
    // Check if token[0] was `{key}` or a named attribute so we can display a nice label
    const braceMatch = /^\{([^{}]+)\}/.exec(tokens[0]);
    if (braceMatch) {
      const entry = attrMap.get(braceMatch[1].trim().toLowerCase());
      label = entry ? entry.label : braceMatch[1].trim();
    } else if (!/^[0-9+\-*/().]+$/.test(tokens[0])) {
      const entry = attrMap.get(tokens[0].toLowerCase());
      label = entry ? entry.label : tokens[0];
    } else if (tokens.length >= 2) {
      // e.g. `ra 60 侦查`
      label = tokens.slice(1).join(" ");
    }
    target = firstVal;
    if (tokens.length >= 2 && label !== tokens.slice(1).join(" ")) {
      reason = tokens.slice(1).join(" ");
    }
  } else if (tokens.length >= 2) {
    // e.g. `ra 临时技能 55 额外原因`
    const secondVal = evalArithmetic(tokens[1], attrMap);
    if (secondVal !== null) {
      label = tokens[0];
      target = secondVal;
      reason = tokens.slice(2).join(" ");
    }
  }

  if (target === null) {
    // Attribute name not found on sheet -> still return spec with target = 0? No, let caller report a clear error!
    return {
      cmd: baseCmd,
      hidden,
      rounds,
      bonusPenalty,
      difficulty,
      label: tokens[0],
      target: Number.NaN,
      reason: tokens.slice(1).join(" "),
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
  };
}

/**
 * Compute authentic CoC/Dice! bonus/penalty tens-digit roll for D100 (or multi-die keep lowest/highest for non-100).
 */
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

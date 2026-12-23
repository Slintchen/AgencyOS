import { z } from "zod";
import type { GenericTable } from "../platform/generic-tables.js";
import type { TableProjection } from "../platform/tables.js";

export const tacticalPolicy = z
  .object({
    turns: z
      .array(z.enum(["shared", "ordered"]))
      .min(1)
      .max(2)
      .optional(),
    downVision: z.enum(["keep", "half", "none", "host"]).optional(),
    downMove: z.enum(["allow", "deny", "host"]).optional(),
    /** Allow hosts and events to exhaust a token's current round movement, never sheet resources. */
    exhaust: z.boolean().optional(),
    annotations: z.number().int().min(0).max(30).optional(),
    volume: z.number().min(0).max(1).optional(),
  })
  .strict();
export type TacticalPolicy = z.infer<typeof tacticalPolicy>;
export const tacticalBinding = z
  .object({
    movement: z.string().trim().max(160).optional(),
    vision: z.string().trim().max(160).optional(),
    bar: z.boolean().optional(),
    downAt: z.number().finite().optional(),
  })
  .strict();
export type TacticalBinding = z.infer<typeof tacticalBinding>;
export type TacticalCard = {
  id: string;
  name: string;
  owner?: string;
  equipment?: string[];
  movement?: number;
  vision?: number;
  down?: boolean;
  bars?: {
    name: string;
    current: number;
    max: number;
    see: "all" | "owner" | "hosts";
    color: string;
    field?: string;
    resource?: boolean;
  }[];
};
export type TacticalSource<I> = (
  instance: I,
  table: TableProjection,
  generic?: GenericTable,
) => Promise<TacticalCard[]>;

// Deterministic arithmetic only. Each reference is resolved by the module against its sheet.
type ReadNumber = (key: string, part: "current" | "max") => number;
export function tacticalNumber(text: string, read: ReadNumber) {
  return parseNumber(text, read, false);
}
// Check references and constant errors without inventing values for an unfilled sheet.
export function validateTacticalFormula(text: string, checkField: (field: string) => void) {
  parseNumber(
    text,
    (key) => {
      checkField(key);
      return NaN;
    },
    true,
  );
}
function parseNumber(text: string, read: ReadNumber, checking: boolean) {
  const fail = (): never => {
    throw Error("战棋公式无效，请检查字段、括号和除数");
  };
  if (!text || text.length > 160) fail();
  let i = 0;
  function take(token: string) {
    while (/\s/.test(text.charAt(i))) i++;
    if (!text.startsWith(token, i)) return false;
    i += token.length;
    return true;
  }
  function atom(): number {
    if (take("-")) return -atom();
    if (take("+")) return atom();
    if (take("(")) {
      const n = sum();
      if (!take(")")) fail();
      return n;
    }
    const ref = /^\[([\w\u4e00-\u9fa5-]+)(?:\.(current|max))?\]/.exec(text.slice(i));
    if (ref) {
      i += ref[0].length;
      return read(ref[1], ref[2] === "max" ? "max" : "current");
    }
    const num = /^\d+(?:\.\d+)?/.exec(text.slice(i));
    if (num) {
      i += num[0].length;
      return Number(num[0]);
    }
    const fn = /^(floor|ceil|round|min|max|clamp)/.exec(text.slice(i));
    if (!fn) return fail();
    i += fn[0].length;
    if (!take("(")) fail();
    const args = [sum()];
    while (take(",")) args.push(sum());
    if (!take(")")) fail();
    const [a, b, c] = args;
    if (args.length === 1) {
      if (fn[0] === "floor") return Math.floor(a);
      if (fn[0] === "ceil") return Math.ceil(a);
      if (fn[0] === "round") return Math.round(a);
    }
    if (args.length === 2) {
      if (fn[0] === "min") return Math.min(a, b);
      if (fn[0] === "max") return Math.max(a, b);
    }
    if (
      fn[0] === "clamp" &&
      args.length === 3 &&
      (b <= c || (checking && (Number.isNaN(b) || Number.isNaN(c))))
    )
      return Math.min(c, Math.max(b, a));
    return fail();
  }
  function product() {
    let n = atom();
    while (true) {
      if (take("*")) n *= atom();
      else if (take("/")) {
        const d = atom();
        if (d === 0) fail();
        n /= d;
      } else return n;
    }
  }
  function sum() {
    let n = product();
    while (true) {
      if (take("+")) n += product();
      else if (take("-")) n -= product();
      else return n;
    }
  }
  const result = sum();
  if (text.slice(i).trim() || (!Number.isFinite(result) && !(checking && Number.isNaN(result))))
    fail();
  return result;
}

import { randomInt } from "node:crypto";

// Dice expressions, v1: dice terms `XdN` with an optional `khK` / `klK` (keep the K highest or
// lowest), integer constants, joined by + and -. Examples: 6d4, 1d100, 1d6+1d4+2, 2d20kh1.
// The platform only reports faces and totals; deciding what a result means is the module's job.
export const diceLimits = {
  maxTerms: 10,
  maxDicePerTerm: 100,
  minSides: 2,
  maxSides: 1000,
  maxConstant: 100000,
  maxLength: 200,
} as const;

export type DiceKeep = { mode: "highest" | "lowest"; count: number };
export type ParsedDiceTerm = {
  kind: "dice";
  sign: 1 | -1;
  count: number;
  sides: number;
  keep: DiceKeep | null;
};
export type ParsedConstantTerm = { kind: "constant"; sign: 1 | -1; value: number };
export type ParsedExpression = {
  expression: string;
  terms: (ParsedDiceTerm | ParsedConstantTerm)[];
};
/** One dice term as recorded. `kept[i]` says whether `faces[i]` counts towards the total. */
export type DiceTerm = {
  sign: 1 | -1;
  count: number;
  sides: number;
  keep: DiceKeep | null;
  faces: number[];
  kept: boolean[];
};
export type DiceOutcome = {
  expression: string;
  terms: DiceTerm[];
  /** Sum of the constant terms, with their signs. */
  modifier: number;
  total: number;
};
/** Returns one face, 1 to `sides`. */
export type DieSource = (sides: number) => number;

export class DiceExpressionError extends Error {}

const termPattern = /^(?:(\d+)?d(\d+)(?:(kh|kl)(\d+))?|(\d+))$/;

export function parseDiceExpression(input: string): ParsedExpression {
  const text = input.replace(/\s+/g, "").toLowerCase();
  if (!text) throw new DiceExpressionError("请填写骰式，例如 1d100 或 2d6+3。");
  if (text.length > diceLimits.maxLength)
    throw new DiceExpressionError(`骰式最长 ${diceLimits.maxLength} 个字符。`);
  if (!/^[+-]?[0-9dkhl]+(?:[+-][0-9dkhl]+)*$/.test(text))
    throw new DiceExpressionError("骰式只能包含 XdN、khK、klK、整数和加减号。");
  const parts = text.match(/[+-]?[^+-]+/g)!;
  if (parts.length > diceLimits.maxTerms)
    throw new DiceExpressionError(`骰式最多 ${diceLimits.maxTerms} 项。`);
  const terms = parts.map((part): ParsedDiceTerm | ParsedConstantTerm => {
    const sign = part.startsWith("-") ? -1 : 1;
    const body = part.replace(/^[+-]/, "");
    const match = termPattern.exec(body);
    if (!match) throw new DiceExpressionError(`无法识别骰式中的「${body}」。`);
    const [, countText, sidesText, keepMode, keepText, constantText] = match;
    if (constantText !== undefined) {
      const value = Number(constantText);
      if (value > diceLimits.maxConstant)
        throw new DiceExpressionError(`常数不能超过 ${diceLimits.maxConstant}。`);
      return { kind: "constant", sign, value };
    }
    const count = countText === undefined ? 1 : Number(countText);
    const sides = Number(sidesText);
    if (count < 1 || count > diceLimits.maxDicePerTerm)
      throw new DiceExpressionError(`每项最多 ${diceLimits.maxDicePerTerm} 颗骰子，至少 1 颗。`);
    if (sides < diceLimits.minSides || sides > diceLimits.maxSides)
      throw new DiceExpressionError(
        `骰子面数须在 ${diceLimits.minSides} 到 ${diceLimits.maxSides} 之间。`,
      );
    let keep: DiceKeep | null = null;
    if (keepMode) {
      const keepCount = Number(keepText);
      if (keepCount < 1 || keepCount > count)
        throw new DiceExpressionError("保留的骰子数须在 1 到该项骰子数之间。");
      keep = { mode: keepMode === "kh" ? "highest" : "lowest", count: keepCount };
    }
    return { kind: "dice", sign, count, sides, keep };
  });
  if (!terms.some((term) => term.kind === "dice"))
    throw new DiceExpressionError("骰式至少要包含一项骰子。");
  return { expression: formatTerms(terms), terms };
}

function formatTerms(terms: ParsedExpression["terms"]) {
  return terms
    .map((term, index) => {
      const sign = term.sign < 0 ? "-" : index ? "+" : "";
      if (term.kind === "constant") return sign + term.value;
      const keep = term.keep ? (term.keep.mode === "highest" ? "kh" : "kl") + term.keep.count : "";
      return `${sign}${term.count}d${term.sides}${keep}`;
    })
    .join("");
}

function keptFaces(faces: number[], keep: DiceKeep | null) {
  if (!keep) return faces.map(() => true);
  // Ties go to the earlier die, so the same faces always keep the same dice.
  const order = faces
    .map((face, index) => ({ face, index }))
    .sort(
      (a, b) => (keep.mode === "highest" ? b.face - a.face : a.face - b.face) || a.index - b.index,
    )
    .slice(0, keep.count)
    .map((entry) => entry.index);
  return faces.map((_, index) => order.includes(index));
}

export const cryptoDie: DieSource = (sides) => randomInt(1, sides + 1);

/** Rolls every dice term in order, left to right and die by die. */
export function rollParsed(parsed: ParsedExpression, die: DieSource = cryptoDie): DiceOutcome {
  let modifier = 0;
  const terms: DiceTerm[] = [];
  for (const term of parsed.terms) {
    if (term.kind === "constant") {
      modifier += term.sign * term.value;
      continue;
    }
    const faces = Array.from({ length: term.count }, () => die(term.sides));
    for (const face of faces)
      if (!Number.isInteger(face) || face < 1 || face > term.sides)
        throw new Error(`Die source returned ${face} for a d${term.sides}.`);
    terms.push({
      sign: term.sign,
      count: term.count,
      sides: term.sides,
      keep: term.keep,
      faces,
      kept: keptFaces(faces, term.keep),
    });
  }
  return { expression: parsed.expression, terms, modifier, total: totalOf(terms, modifier) };
}

export function totalOf(terms: DiceTerm[], modifier: number) {
  return terms.reduce(
    (sum, term) =>
      sum + term.sign * term.faces.reduce((acc, face, i) => acc + (term.kept[i] ? face : 0), 0),
    modifier,
  );
}

export function rollExpression(expression: string, die: DieSource = cryptoDie) {
  return rollParsed(parseDiceExpression(expression), die);
}

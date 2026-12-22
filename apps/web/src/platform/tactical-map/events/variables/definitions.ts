import { walkSteps } from "../tree";
import {
  variableRef,
  type Book,
  type Condition,
  type Ref,
  type Selection,
  type Variable,
} from "../types";
import { builtins, validValue } from "./model";

export type Usage = Selection & { label: string };

// Count navigable nodes, not individual comparisons within a compound condition.
export function variableUsages(events: Book["events"], ref: Ref): Usage[] {
  const matches = (item: Ref) => item.variable === ref.variable && item.scene === ref.scene;
  const reads = (condition: Condition): boolean => {
    switch (condition.op) {
      case "all":
      case "any":
        return condition.conditions.some(reads);
      case "not":
        return reads(condition.condition);
      case "compare":
        return matches(condition);
      case "players_in_scene":
        return false;
    }
  };
  const results: Usage[] = [];
  const number = (index: number) => String(index + 1).padStart(2, "0");
  for (const [index, event] of events.entries()) {
    const eventId = event.id;
    const prefix = `E${number(index)} ${event.title}`;
    if (event.binding?.kind === "watch" && matches(event.binding.condition)) {
      results.push({ eventId, label: `${prefix} · 变量监听` });
    }
    for (const [i, step] of walkSteps(event.steps).entries()) {
      const writes = step.kind === "variable" && matches(step);
      if (writes || (step.kind === "condition" && step.branches.some((b) => reads(b.condition)))) {
        const label = `${prefix} #${number(i)} ${writes ? "变量操作" : "条件判断"}`;
        results.push({ eventId, stepId: step.id, label });
      }
    }
  }
  return results;
}

export const variableLimit = 256;

// Check the latest book on commit: a disabled control alone cannot protect references.
export function editVariable(
  book: Book,
  original: Variable | undefined,
  next: Variable | null,
): Book {
  if (original && !book.variables.includes(original)) throw Error("变量已变更，请重新选择");
  if (original && (!next || next.type !== original.type || next.scene !== original.scene)) {
    if (variableUsages(book.events, variableRef(original)).length) {
      throw Error("请先解除引用，再更改范围、类型或删除变量");
    }
  }
  if (!next) return { ...book, variables: book.variables.filter((v) => v !== original) };
  if (!original && book.variables.length >= variableLimit) throw Error("变量数量已达 256 个");
  const name = next.name.trim();
  if (!name || name.length > 80) throw Error("变量名称需为 1 至 80 个字符");
  if (original && original.id !== next.id) throw Error("不能更改变量标识");
  if (builtins.some((v) => v.variable === next.id)) throw Error("内置变量只读");
  if (!validValue(next.type, next.initialValue)) throw Error("请检查初始值的类型和范围");
  for (const v of book.variables) {
    if (v === original || v.scene !== next.scene) continue;
    if (v.id === next.id) throw Error("此范围内已有相同标识的变量");
    if (v.name.trim() === name) throw Error("此范围内已有同名变量");
  }
  if (
    original &&
    original.name === name &&
    original.scene === next.scene &&
    original.type === next.type &&
    original.initialValue === next.initialValue
  )
    return book;
  const saved = { ...next, name };
  const variables = original
    ? book.variables.map((v) => (v === original ? saved : v))
    : [...book.variables, saved];
  return { ...book, variables };
}

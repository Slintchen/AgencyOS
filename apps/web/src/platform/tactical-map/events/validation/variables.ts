import { variableKey, variableRef, type Book, type Compare, type Ref, type Step } from "../types";
import { builtins, typeLabels, validValue, variableType } from "../variables/model";
import { named, type boardChecks } from "./board";
import { validId, type Report } from "./tree";

const reserved = (id: string) => builtins.some((v) => v.variable === id);
export function variableChecks(book: Book, board: ReturnType<typeof boardChecks>, report: Report) {
  const ids = new Set<string>();
  const names = new Set<string>();
  if (book.variables.length > 256) report("variables", "工程最多 256 个变量");
  book.variables.forEach((v, i) => {
    const path = `variables[${i}]`;
    const id = variableKey(variableRef(v));
    const name = JSON.stringify([v.scene, v.name.trim()]);
    if (v.scope === "scene") board.scene(v.scene, `${path}.scene`, report);
    if (reserved(v.id)) report(`${path}.id`, "不能覆盖内置变量");
    if (!validId(v.id) || ids.has(id)) report(`${path}.id`, "变量编号无效或在同一范围内重复");
    ids.add(id);
    if (!named(v.name, 80)) report(`${path}.name`, "变量名称须为 1–80 个字符");
    else if (names.has(name)) report(`${path}.name`, "同一范围内的变量名称不能重复");
    names.add(name);
    if (!validValue(v.type, v.initialValue))
      report(`${path}.initialValue`, `初始值不符合${typeLabels[v.type]}类型或超出范围`);
  });

  function resolve(ref: Ref, path: string, add: Report) {
    if (ref.scene !== undefined) board.scene(ref.scene, `${path}.scene`, add);
    const type = variableType(book, ref);
    if (!type || !validId(ref.variable))
      add(
        `${path}.variable`,
        reserved(ref.variable) ? "内置变量不属于任何地图" : "变量不存在或范围不匹配",
      );
    return type;
  }
  function compare(c: Compare, path: string, add: Report) {
    const type = resolve(c, path, add);
    if (type && !validValue(type, c.value))
      add(`${path}.value`, `比较值不符合${typeLabels[type]}类型或超出范围`);
    if (type === "boolean" && c.comparator !== "eq" && c.comparator !== "ne")
      add(`${path}.comparator`, "真值只能判断相等或不相等");
  }
  function change(step: Extract<Step, { kind: "variable" }>, path: string, add: Report) {
    if (reserved(step.variable)) return add(`${path}.variable`, "内置变量只读，不能修改");
    const type = resolve(step, path, add);
    if (!type) return;
    const op = step.operation;
    const field = `${path}.operation`;
    if (op.type === "set") {
      if (!validValue(type, op.value))
        add(`${field}.value`, `赋值不符合${typeLabels[type]}类型或超出范围`);
    } else if (op.type === "toggle") {
      if (type !== "boolean") add(`${field}.type`, "只有真值可以取反");
    } else if (type === "boolean" || type === "string")
      add(`${field}.type`, "只有数值变量可以增减");
    else if (!Number.isFinite(op.amount) || (type === "int" && !Number.isSafeInteger(op.amount)))
      add(`${field}.amount`, type === "int" ? "增减量须为安全整数" : "增减量须为有限数值");
  }
  return { compare, change };
}

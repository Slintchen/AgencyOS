import type { Condition, Script, Step } from "../types";

export type Report = (path: string, message: string, stepId?: string) => void;

export const validId = (id: string, max = 64) =>
  typeof id === "string" && id.length <= max && /^[a-zA-Z0-9_:-]+$/.test(id);

export function fail(path: string, message: string): never {
  throw Error(`事件工程 ${path}：${message}`);
}

// All IDs below the event root share one namespace, including the else chains.
// Array indices are diagnostic paths only; the editor follows stable step IDs.
export function walkTree(
  event: Script,
  root: string,
  report: Report,
  visit?: {
    step: (item: Step, path: string) => void;
    condition: (condition: Condition, path: string, stepId: string) => void;
  },
) {
  const seen = new Set<string>();
  let count = 0;
  function identify(id: string, path: string, stepId?: string) {
    if (!validId(id)) report(path, "编号须为 1–64 位英文、数字、下划线、冒号或短横线", stepId);
    if (seen.has(id)) report(path, "同一事件内的触发器、分支和步骤编号不能重复", stepId);
    seen.add(id);
  }
  event.triggers.forEach((trigger, i) => identify(trigger.id, `${root}.triggers[${i}].id`));

  function expression(item: Condition, path: string, stepId: string, depth: number) {
    if (depth > 8) return report(path, "条件表达式最多嵌套 8 层", stepId);
    if (item.op === "all" || item.op === "any") {
      if (!item.conditions.length || item.conditions.length > 16)
        report(`${path}.conditions`, "请设置 1–16 个子条件", stepId);
      item.conditions.forEach((child, i) =>
        expression(child, `${path}.conditions[${i}]`, stepId, depth + 1),
      );
    } else if (item.op === "not")
      expression(item.condition, `${path}.condition`, stepId, depth + 1);
    else visit?.condition(item, path, stepId);
  }

  function walk(steps: Step[], path: string, depth: number, parent?: string) {
    if (depth > 8) return report(path, "条件分支最多嵌套 8 层", parent);
    if (steps.length > 64) report(path, "每条步骤链最多 64 步", parent);
    steps.forEach((step, i) => {
      const at = `${path}[${i}]`;
      if (++count === 257) report(at, "单个事件所有分支合计最多 256 步", step.id);
      identify(step.id, `${at}.id`, step.id);
      visit?.step(step, at);
      if (step.kind !== "condition") return;
      if (!step.branches.length || step.branches.length > 16)
        report(`${at}.branches`, "请设置 1–16 个条件分支", step.id);
      step.branches.forEach((branch, j) => {
        const branchPath = `${at}.branches[${j}]`;
        identify(branch.id, `${branchPath}.id`, step.id);
        expression(branch.condition, `${branchPath}.condition`, step.id, 0);
        walk(branch.steps, `${branchPath}.steps`, depth + 1, step.id);
      });
      if (step.else) {
        identify(step.else.id, `${at}.else.id`, step.id);
        walk(step.else.steps, `${at}.else.steps`, depth + 1, step.id);
      }
    });
  }
  walk(event.steps, `${root}.steps`, 0);
}

export function checkStepTree(event: Script): void {
  walkTree(event, "event", fail);
}

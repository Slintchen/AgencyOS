import { at, inside, same } from "../model";
import type { Project } from "../scenes";
import {
  newId,
  variableRef,
  type Action,
  type Book,
  type Chain,
  type Compare,
  type Condition,
  type Insert,
  type Ref,
  type Script,
  type Step,
} from "./types";
import { indexProject } from "./validation/references";
import { checkStepTree } from "./validation/tree";

function children(step: Step): Chain[] {
  if (step.kind !== "condition") return [];
  return step.else ? [...step.branches, step.else] : step.branches;
}

type Location = { steps: Step[]; index: number; branchId?: string };

// Preorder is shared by the graph and the inspector. A branch (including else) is a
// chain, not a step: it has an insertion point even when it has no children yet.
function* locations(steps: Step[], branchId?: string): Generator<Location> {
  for (const [index, step] of steps.entries()) {
    yield { steps, index, branchId };
    for (const branch of children(step)) yield* locations(branch.steps, branch.id);
  }
}

export function walkSteps(steps: Step[]): Step[] {
  return Array.from(locations(steps), (at) => at.steps[at.index]);
}

export function locateStep(event: Script, id: string): Location | undefined {
  for (const at of locations(event.steps)) if (at.steps[at.index].id === id) return at;
}

export function findStep(event: Script, id: string): Step | undefined {
  const at = locateStep(event, id);
  return at?.steps[at.index];
}

export function isCycle(step: Step, target: Insert): boolean {
  return walkSteps([step]).some(
    (item) => item.id === target.after || children(item).some((b) => b.id === target.branchId),
  );
}

function requireStep(event: Script, id: string): Location {
  const at = locateStep(event, id);
  if (!at) throw Error("找不到这一步，请重新选择节点。");
  return at;
}

function insertion(event: Script, { eventId, after, branchId }: Insert): Location {
  if (eventId !== event.id) throw Error("不能跨事件连接步骤。");
  if (after !== undefined) {
    const previous = requireStep(event, after);
    if (branchId !== undefined && previous.branchId !== branchId)
      throw Error("前一步不在所选分支内。");
    return { ...previous, index: previous.index + 1 };
  }
  if (branchId === undefined) return { steps: event.steps, index: 0 };
  const branch = walkSteps(event.steps)
    .flatMap(children)
    .find((item) => item.id === branchId);
  if (!branch) throw Error("找不到这个分支，请重新选择插入位置。");
  return { steps: branch.steps, branchId, index: 0 };
}

// Copy only the edited chain and its ancestors, leaving older history entries intact.
function splice(event: Script, at: Location, count: number, ...items: Step[]): Script {
  const edited = at.steps.slice();
  edited.splice(at.index, count, ...items);
  function branch<T extends Chain>(item: T): T {
    const steps = item.id === at.branchId ? edited : descend(item.steps);
    return steps === item.steps ? item : { ...item, steps };
  }
  function descend(steps: Step[]): Step[] {
    const next = steps.map((step) => {
      if (step.kind !== "condition") return step;
      const branches = step.branches.map(branch);
      const otherwise = step.else && branch(step.else);
      if (otherwise === step.else && branches.every((item, i) => item === step.branches[i]))
        return step;
      return { ...step, branches, ...(otherwise && { else: otherwise }) };
    });
    return next.every((item, i) => item === steps[i]) ? steps : next;
  }
  return { ...event, steps: at.branchId === undefined ? edited : descend(event.steps) };
}

function finish(event: Script): Script {
  checkStepTree(event);
  if (!event.positions) return event;
  const keep = new Set(["@root", ...walkSteps(event.steps).map((step) => step.id)]);
  const entries = Object.entries(event.positions);
  if (entries.every(([id]) => keep.has(id))) return event;
  return { ...event, positions: Object.fromEntries(entries.filter(([id]) => keep.has(id))) };
}

export function replaceStep(event: Script, step: Step): Script {
  return finish(splice(event, requireStep(event, step.id), 1, step));
}

export function removeStep(event: Script, id: string): Script {
  return finish(splice(event, requireStep(event, id), 1));
}

export function insertStep(event: Script, target: Insert, step: Step): Script {
  return finish(splice(event, insertion(event, target), 0, step));
}

export function moveStep(event: Script, id: string, target: Insert): Script {
  const source = requireStep(event, id);
  const step = source.steps[source.index];
  if (isCycle(step, target)) throw Error("不能把节点连到自身或自己的分支内。");
  const destination = insertion(event, target);
  if (destination.branchId === source.branchId && destination.index === source.index) return event;
  // Re-resolve the predecessor by ID after removal. Its index and even its subtree
  // may have changed. Validate and prune positions only after the atomic move.
  return insertStep(splice(event, source, 1), target, step);
}

type ActionField<T extends Action["op"]> = Extract<Action, { op: T }>;
export const actionTitles: Record<Action["op"], string> = {
  cell: "变更地图",
  weather: "环境演出",
  move: "移动棋子",
  manage: "管理棋子",
  portal: "通过入口",
  transfer: "集结传送",
  face: "调整朝向",
  emotion: "情绪与跳跃",
};
export const cellTitles: Record<ActionField<"cell">["kind"], string> = {
  hide: "隐藏物件",
  reveal: "揭示物件",
  private: "仅向指定玩家揭示",
  wall: "遮挡视线",
  passage: "移除视线遮挡",
  light: "设置光源",
  removeLight: "移除光源",
  spawn: "设置集结点",
  removeSpawn: "移除集结点",
  prop: "变更摆件",
};
export const weatherTitles: Record<ActionField<"weather">["weather"], string> = {
  clear: "晴朗",
  rain: "雨",
  snow: "雪",
  fog: "雾",
  storm: "雷雨",
  dust: "飘尘",
  leaves: "落叶",
};
export const effectTitles: Record<ActionField<"weather">["effect"], string> = {
  none: "无",
  flash: "闪光",
  thunder: "雷声与闪光",
  shake: "震动",
  door: "门声",
  steps: "脚步声",
  glass: "玻璃声",
  fade: "渐暗",
};
export const emotionTitles: Record<ActionField<"emotion">["icon"], string> = {
  "!": "惊讶",
  "?": "疑惑",
  spiral: "眩晕",
  skull: "骷髅",
  heart: "爱心",
  sleep: "睡觉",
  anger: "生气",
  music: "愉快",
  sweat: "紧张",
  dots: "无语",
  "": "清除情绪",
};
export const facingTitles = ["向下", "向左", "向右", "向上"];

export const stepTitles = {
  presentation: "显示对话",
  wait: "等待",
  variable: "设置变量",
  condition: "条件分支",
  ...actionTitles,
};
export type StepChoice = keyof typeof stepTitles;

export function defaultAction(op: Action["op"], event: Script, project: Project): Action {
  const home = project.rooms.find((room) => room.id === event.home);
  if (!home) throw Error("请先指定事件所在的场景。");
  const map = home.history.scene;
  if (op === "weather") {
    const weather = (Object.keys(weatherTitles) as ActionField<"weather">["weather"][]).find(
      (name) => name === map.weather,
    );
    return { op, scene: home.id, weather: weather ?? "clear", effect: "flash", durationMs: 420 };
  }
  if (op === "cell") {
    const trigger = event.triggers.find((t) => t.type === "enter_zone" && t.scene === home.id);
    const point = event.binding?.kind === "interact" ? event.binding.point : trigger;
    const { x, y } =
      point && "x" in point && inside(map, point)
        ? point
        : { x: Math.floor(map.width / 2), y: Math.floor(map.height / 2) };
    return { op, scene: home.id, kind: "reveal", x, y };
  }

  const rooms = [home, ...project.rooms.filter((room) => room !== home)];
  // Only move has an explicit source scene; other operations need a pawn that
  // can be resolved from the event's home, even across duplicated templates.
  const { owner } = indexProject(project);
  const available = (id: string) => op === "move" || owner(home.id, id) !== null;
  const source = rooms.find((room) => room.history.scene.pawns.some((p) => available(p.id)));
  if (!source) {
    if (rooms.some((room) => room.history.scene.pawns.length))
      throw Error("其他场景的棋子编号重复，请先在当前场景放置一枚棋子。");
    throw Error("请先在「棋子」图层放置一枚棋子。");
  }
  const scene = source.history.scene;
  const pawns = scene.pawns.filter((p) => available(p.id));
  const bound = event.binding?.kind === "interact" ? event.binding.pawnId : undefined;
  const pawn = pawns.find((p) => p.id === bound) ?? pawns[0];
  const { id } = pawn;
  switch (op) {
    case "move": {
      const { x, y } = pawn;
      const next = [
        { x: x + 1, y },
        { x: x - 1, y },
        { x, y: y + 1 },
        { x, y: y - 1 },
      ].find(
        (p) =>
          inside(scene, p) &&
          !scene.blocked[at(scene, p)] &&
          !scene.pawns.some((other) => same(other, p)),
      );
      return { op, id, scene: source.id, x: next?.x ?? x, y: next?.y ?? y, speed: 1 };
    }
    case "manage":
      return { op, id };
    case "face":
      return { op, id, facing: pawn.facing === 3 ? 0 : 3 };
    case "emotion":
      return { op, id, icon: "!", jump: true };
    case "portal": {
      const ready = pawns.find((p) => scene.portals?.some((portal) => same(p, portal)));
      return { op, id: bound === id ? id : (ready?.id ?? id) };
    }
    case "transfer": {
      const room = rooms.find((r) => r.history.scene.spawns?.length);
      const spawn = room?.history.scene.spawns?.[0];
      if (room && spawn) return { op, scene: room.id, group: spawn.group, ids: [id] };
      // A previous step can create a rally point on an otherwise empty map.
      for (const step of walkSteps(event.steps)) {
        if (
          step.kind === "tactical_action" &&
          step.action.op === "cell" &&
          step.action.kind === "spawn"
        )
          return { op, scene: step.action.scene, group: step.action.group ?? "入口", ids: [id] };
      }
      return { op, scene: home.id, group: "入口", ids: [id] };
    }
  }
}

export function defaultStep(choice: StepChoice, event: Script, book: Book, project: Project): Step {
  const id = newId();
  if (choice === "presentation") return { id, kind: choice, text: "旁白：远处传来一阵回响。" };
  if (choice === "wait") return { id, kind: choice, durationMs: 500 };
  if (choice !== "variable" && choice !== "condition")
    return { id, kind: "tactical_action", action: defaultAction(choice, event, project) };

  const variable =
    book.variables.find((v) => v.scene === event.home) ??
    book.variables.find((v) => v.scope === "global") ??
    book.variables[0];
  const value = variable?.type === "boolean" ? true : variable?.initialValue;
  if (choice === "variable") {
    if (!variable) throw Error("请先创建地图变量或全局变量。");
    return { id, kind: choice, ...variableRef(variable), operation: { type: "set", value } };
  }
  const condition: Condition = variable
    ? { op: "compare", ...variableRef(variable), comparator: "eq", value }
    : { op: "players_in_scene", scene: event.home };
  return {
    id,
    kind: choice,
    branches: [{ id: newId(), condition, steps: [] }],
    else: { id: newId(), steps: [] },
  };
}

export function stepLabel(step: Step): string {
  if (step.kind === "action") return "外部命令";
  return step.kind === "tactical_action" ? actionTitles[step.action.op] : stepTitles[step.kind];
}

// Keep free-form user text separate from the scope and value badges. The inspector
// and accessible labels consume the same summary as a single line of text.
type Summary = { scope?: "地图" | "全局"; body: string; badge?: string };
export function summaryText({ scope, body, badge }: Summary): string {
  return [scope, body, badge].filter(Boolean).join(" ");
}

function variableSummary(ref: Ref, book: Book, badge: string): Summary {
  if (!ref.scene && ref.variable === "round") return { body: "当前回合", badge };
  if (!ref.scene && ref.variable === "current_time") return { body: "当前时间", badge };
  const variable = book.variables.find((v) => v.id === ref.variable && v.scene === ref.scene);
  return variable
    ? { scope: variable.scope === "scene" ? "地图" : "全局", body: variable.name, badge }
    : { body: "变量已失效", badge };
}

function sceneName(project: Project, id: string): string {
  return project.rooms.find((r) => r.id === id)?.history.scene.name ?? "场景已失效";
}

const comparators = { eq: "=", ne: "≠", lt: "<", lte: "≤", gt: ">", gte: "≥" };
function comparisonSummary(condition: Compare, book: Book): Summary {
  return variableSummary(
    condition,
    book,
    `${comparators[condition.comparator]} ${JSON.stringify(condition.value)}`,
  );
}

export function rootSummary({ binding, triggers }: Script, book: Book): Summary {
  if (binding?.kind === "interact") return { body: "靠近后按 E", badge: `≤ ${binding.range} 格` };
  if (binding?.kind === "watch") return comparisonSummary(binding.condition, book);
  const first = triggers[0];
  if (!first) return { body: "尚未设置触发方式" };
  if (triggers.some((t) => t.type !== first.type))
    return { body: "多种触发方式", badge: `${triggers.length} 项` };
  switch (first.type) {
    case "enter_zone":
      return triggers.some((t) => t.type === "enter_zone" && t.radius > 0)
        ? { body: "踏入触发区域", badge: `${triggers.length} 处` }
        : { body: "玩家踏入任一格", badge: `${triggers.length} 格` };
    case "round":
      return triggers.length === 1
        ? { body: `第 ${first.round} 回合` }
        : { body: "回合触发", badge: `${triggers.length} 项` };
    case "teleport":
      return { body: "传送时触发" };
    case "manual":
      return { body: "主持手动触发" };
    case "enter_scene":
      if (triggers.length === 1 && first.ids)
        return { body: "指定玩家到齐", badge: `${first.ids.length} 人` };
      return { body: "玩家进入场景" };
  }
}

export function conditionDetail(condition: Condition, book: Book, project: Project): string {
  switch (condition.op) {
    case "players_in_scene":
      return `玩家在${sceneName(project, condition.scene)}`;
    case "compare":
      return summaryText(comparisonSummary(condition, book));
    case "not":
      return `非（${conditionDetail(condition.condition, book, project)}）`;
    case "all":
    case "any":
      return `${condition.op === "all" ? "全部" : "任一"}满足 · ${condition.conditions.length} 项条件`;
  }
}

function pawnName(project: Project, id: string, scene?: string): string {
  const preferred = project.rooms.find((r) => r.id === (scene ?? project.active));
  const local = preferred?.history.scene.pawns.find((p) => p.id === id);
  if (local) return local.name || "未命名棋子";
  const { rooms, owner } = indexProject(project);
  const resolved = owner(project.active, id, scene);
  if (resolved === null) return "棋子编号重复";
  if (!resolved) return "棋子已失效";
  return rooms.get(resolved)?.history.scene.pawns.find((p) => p.id === id)?.name || "未命名棋子";
}

function actionDetail(action: Exclude<Action, { op: "cell" }>, project: Project): string {
  if (action.op === "weather")
    return `${weatherTitles[action.weather]} · ${effectTitles[action.effect]}`;
  if (action.op === "transfer")
    return `${action.ids.length} 枚 → ${sceneName(project, action.scene)} · ${action.group}`;
  const name = pawnName(project, action.id, action.op === "move" ? action.scene : undefined);
  switch (action.op) {
    case "move":
      return `${name} → (${action.x}, ${action.y}) · ${action.speed ?? 1}×`;
    case "face":
      return `${name} · ${facingTitles[action.facing]}`;
    case "emotion":
      return `${name} · ${emotionTitles[action.icon]}${action.jump ? " + 跳跃" : ""}`;
    case "portal":
      return `${name} · 脚下的入口`;
    case "manage": {
      if (action.remove) return `移除 ${name}`;
      const changes = [
        action.hidden !== undefined && (action.hidden ? "隐藏" : "显示"),
        action.locked !== undefined && (action.locked ? "锁定" : "解锁"),
        action.faction,
        action.controller !== undefined && "控制权",
        action.override !== undefined &&
          (action.override === null ? "跟随角色卡" : action.override ? "倒地" : "站立"),
        action.exhaust && "本回合移动额度归零",
      ].filter(Boolean);
      return changes.length ? [name, ...changes].join(" · ") : `${name} · 未设置变更`;
    }
  }
}

export function stepSummary(step: Step, book: Book, project: Project): Summary {
  switch (step.kind) {
    case "action":
      return { body: step.action };
    case "presentation":
      return { body: step.text.trim().replace(/\s+/g, " ") || "未填写对话" };
    case "wait":
      return { body: `${step.durationMs} 毫秒` };
    case "tactical_action": {
      const { action } = step;
      return action.op === "cell"
        ? { body: cellTitles[action.kind], badge: `(${action.x}, ${action.y})` }
        : { body: actionDetail(action, project) };
    }
    case "variable": {
      const op = step.operation;
      if (op.type === "set") return variableSummary(step, book, `← ${JSON.stringify(op.value)}`);
      if (op.type === "toggle") return variableSummary(step, book, "· 取反");
      return variableSummary(step, book, `${op.type === "add" ? "+" : "−"} ${op.amount}`);
    }
    case "condition":
      return {
        body:
          step.branches.length === 1
            ? conditionDetail(step.branches[0].condition, book, project)
            : `${step.branches.length} 条条件分支${step.else ? " + 否则" : ""}`,
      };
  }
}

export function stepDetail(step: Step, book: Book, project: Project): string {
  return summaryText(stepSummary(step, book, project));
}

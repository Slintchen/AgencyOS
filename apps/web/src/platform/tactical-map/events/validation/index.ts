import type { Project } from "../../scenes";
import type { Book, Issue, Trigger } from "../types";
import { boardChecks, integer, named, within } from "./board";
import { payload } from "./parse";
import { validId, walkTree, type Report } from "./tree";
import { variableChecks } from "./variables";

export { checkStepTree } from "./tree";
export { parseBook } from "./parse";
export { sceneInUse } from "./references";

function triggerKey(t: Trigger) {
  if (t.type === "enter_zone") return JSON.stringify([t.type, t.scene, t.x, t.y, t.radius]);
  if (t.type === "enter_scene") return JSON.stringify([t.type, t.scene, t.ids?.slice().sort()]);
  if (t.type === "round") return JSON.stringify([t.type, t.round]);
  return t.type;
}

// A validation pass never modifies the draft. Only designer-authored data participates:
// room.run and runtime variable values have no bearing on whether an event can start.
export function validateBook(
  book: Book,
  project: Project,
  hasTile?: (tile: number) => boolean,
): Issue[] {
  const issues: Issue[] = [];
  const report: Report = (path, message) => issues.push({ path, message });
  const board = boardChecks(project, hasTile);
  const variables = variableChecks(book, board, report);
  if (!integer(book.utcOffsetMinutes, -840, 840))
    report("utcOffsetMinutes", "UTC 偏移须为 -840 至 840 的整数分钟");
  if (book.events.length > 128) report("events", "工程最多 128 个事件");
  const ids = new Set<string>();
  book.events.forEach((event, i) => {
    const root = `events[${i}]`;
    const eventId = event.id;
    const add: Report = (path, message, stepId) =>
      issues.push({ path, message, eventId, ...(stepId !== undefined && { stepId }) });
    const atStep =
      (id: string): Report =>
      (path, message) =>
        add(path, message, id);
    if (!validId(eventId) || ids.has(eventId)) add(`${root}.id`, "事件编号无效或重复");
    ids.add(eventId);
    if (!named(event.title, 120)) add(`${root}.title`, "事件名称须为 1–120 个字符");
    if (event.secretNotes !== undefined && event.secretNotes.length > 4_000)
      add(`${root}.secretNotes`, "主持备注不能超过 4000 个字符");
    if (event.branchGroup !== undefined && !validId(event.branchGroup))
      add(`${root}.branchGroup`, "互斥组编号须为 1–64 位英文、数字、下划线、冒号或短横线");
    board.scene(event.home, `${root}.home`, add, 96);

    const { audience, binding, triggers } = event;
    if ("scene" in audience) board.scene(audience.scene, `${root}.audience.scene`, add);
    if (audience.kind === "witnesses")
      board.point(audience.scene, audience, `${root}.audience`, add, "zone");
    if (audience.kind === "faction" && !named(audience.faction, 24))
      add(`${root}.audience.faction`, "阵营名称须为 1–24 个字符");

    if (!within(triggers.length, 1, 32)) add(`${root}.triggers`, "请设置 1–32 个触发器");
    const keys = new Set<string>();
    triggers.forEach((t, j) => {
      const path = `${root}.triggers[${j}]`;
      const key = triggerKey(t);
      if (keys.has(key)) add(path, "同一事件内的触发条件不能完全相同");
      keys.add(key);
      if ("scene" in t) board.scene(t.scene, `${path}.scene`, add);
      if (t.type === "enter_scene" && t.ids) board.arrival(t.ids, `${path}.ids`, add);
      if (t.type === "enter_zone") {
        board.point(t.scene, t, path, add, "zone");
        if (!within(t.radius, 0, 64)) add(`${path}.radius`, "区域半径须为 0–64 格");
      } else if (t.type === "round" && !integer(t.round, 1, 100_000))
        add(`${path}.round`, "回合数须为 1–100000 的整数");
    });
    if (binding && !keys.has("manual")) add(`${root}.binding`, "交互或监听需要手动触发器");
    if (binding?.kind === "interact") {
      // Following a pawn makes the stored point a snapshot, not a second target.
      if (!binding.pawnId)
        board.point(event.home, binding.point, `${root}.binding.point`, add, "cell");
      if (!within(binding.range, 0, 64)) add(`${root}.binding.range`, "交互距离须为 0–64 格");
      if (binding.pawnId !== undefined && board.owner(event.home, binding.pawnId) !== event.home)
        add(`${root}.binding.pawnId`, "请选择当前场景中的棋子");
    } else if (binding?.kind === "watch")
      variables.compare(binding.condition, `${root}.binding.condition`, add);

    const nodes = new Set(["@root"]);
    walkTree(event, root, add, {
      condition(item, path, stepId) {
        if (item.op === "compare") variables.compare(item, path, atStep(stepId));
        if (item.op === "players_in_scene")
          board.scene(item.scene, `${path}.scene`, atStep(stepId));
      },
      step(item, path) {
        nodes.add(item.id);
        const issue = atStep(item.id);
        if (item.kind === "presentation" && !named(item.text, 4_000))
          issue(`${path}.text`, "对话正文须为 1–4000 个字符");
        if (item.kind === "wait" && !integer(item.durationMs, 50, 30_000))
          issue(`${path}.durationMs`, "等待时长须为 50–30000 毫秒的整数");
        if (item.kind === "action") {
          if (!validId(item.action)) issue(`${path}.action`, "模块命令编号无效");
          try {
            payload(item.payload, `${path}.payload`);
          } catch {
            issue(`${path}.payload`, "模块参数须为大小和层数受限的 JSON 对象");
          }
        }
        if (item.kind === "variable") variables.change(item, path, issue);
        if (item.kind === "tactical_action")
          board.action(item.action, event.home, `${path}.action`, issue);
      },
    });
    for (const [id, point] of Object.entries(event.positions ?? {})) {
      if (!nodes.has(id)) add(`${root}.positions.${id}`, "布局引用的步骤不存在，请重新排列");
      else if (![point.x, point.y].every((n) => within(n, -1_000_000, 1_000_000)))
        add(
          `${root}.positions.${id}`,
          "节点坐标超出范围，请重新排列",
          id === "@root" ? undefined : id,
        );
    }
  });
  board.finish();
  return issues;
}

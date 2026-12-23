import { emptyBook, type Script } from "../events/types";
import { parseBook } from "../events/validation";
import { walkSteps } from "../events/tree";
import type { parseMap } from "../projectFile";
import { publication } from "../publication";
import { rawTile } from "../transform";
import { setupIssues } from "./issues";
import type { Slot, TacticalSetup } from "./types";

export type { TacticalSetup } from "./types";
export { isTacticalSetup } from "./shape";
export { jailSetup } from "./jail";
export { setupIssues };

function definition(event: Script) {
  const { home: _home, binding, once, positions: _positions, ...wire } = event;
  const reasons = [];
  if (binding) reasons.push(binding.kind === "watch" ? "变量监听" : "交互触发");
  if (once === false) reasons.push("重复触发");
  if (reasons.length)
    throw Error(
      `事件「${event.title}」含${reasons.join("、")}。实桌事件每桌仅一次，请在编辑器中改用支持的触发方式。`,
    );
  return wire;
}

/** Convert only the design state. No saving into the editor, upload or user lookup. */
export async function setupFromMap(
  data: Awaited<ReturnType<typeof parseMap>>,
): Promise<TacticalSetup> {
  const { project } = data;
  const { variables, utcOffsetMinutes, events: scripts } = parseBook(project.book ?? emptyBook);
  const events = scripts.map((script) => {
    if (!project.rooms.some((room) => room.id === script.home))
      throw Error(`事件「${script.title}」的所属场景不存在，请先在编辑器修复`);
    return definition(script);
  });
  const slots: Slot[] = [];
  for (const { id: scene, history } of project.rooms) {
    for (const p of history.scene.pawns) {
      if (p.offset?.x || p.offset?.y)
        throw Error(
          `棋子「${p.name}」偏离格子中心，实桌模板只支持整格初始位置，请先在编辑器吸附到格子`,
        );
      if (!p.player) continue;
      if (p.down || p.hidden)
        throw Error(`玩家占位「${p.name}」不能预设倒地或隐藏，请用事件改变状态`);
      slots.push({ id: p.id, name: p.name, x: p.x, y: p.y, scene });
    }
  }
  const props = new Map<string, Set<number>>();
  for (const event of events) {
    for (const step of walkSteps(event.steps)) {
      if (step.kind !== "tactical_action") continue;
      const a = step.action;
      if (a.op !== "cell" || a.kind !== "prop" || !a.tile) continue;
      if (!props.has(a.scene)) props.set(a.scene, new Set());
      props.get(a.scene)!.add(rawTile(a.tile));
    }
  }
  const scenes = await publication(project, data, props);
  const setup = { scenes, slots, events, variables, utcOffsetMinutes };
  const issues = setupIssues(setup);
  if (issues.length) throw Error(issues.slice(0, 4).join("；"));
  return structuredClone(setup);
}

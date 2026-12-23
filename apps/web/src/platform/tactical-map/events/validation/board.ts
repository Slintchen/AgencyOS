import type { Point } from "../../model";
import type { Project } from "../../scenes";
import type { Action } from "../types";
import { indexProject } from "./references";
import { validId, type Report } from "./tree";

export const within = (n: number, min: number, max: number) => n >= min && n <= max;
export const integer = (n: number, min: number, max: number) =>
  Number.isInteger(n) && within(n, min, max);
export const named = (name: string, max: number) => within(name.trim().length, 1, max);

export function boardChecks(project: Project, hasTile?: (tile: number) => boolean) {
  const { rooms, owner, playerIds } = indexProject(project);
  const groups = new Map<string, Set<string>>();
  for (const [id, room] of rooms)
    groups.set(id, new Set(room.history.scene.spawns?.map((p) => p.group)));
  const transfers: (() => void)[] = [];
  function scene(id: string, path: string, report: Report, max = 64) {
    if (!rooms.has(id)) report(path, "请选择存在的场景");
    else if (!validId(id, max)) report(path, `场景编号格式错误或超过 ${max} 位`);
  }

  function point(
    id: string,
    p: Point,
    path: string,
    report: Report,
    mode: "cell" | "move" | "zone",
  ) {
    const room = rooms.get(id);
    const map = room?.history.scene;
    for (const axis of ["x", "y"] as const) {
      const n = p[axis];
      const size = (axis === "x" ? map?.width : map?.height) ?? 256;
      const key = `${path}.${axis}`;
      if (mode === "move" && room?.free) {
        if (!(n >= -0.5 && n < size - 0.5))
          report(key, `移动坐标 ${axis} 超出场景（-0.5 至 ${size - 0.5}，不含上限）`);
      } else if (mode === "zone") {
        if (!within(n, 0, 255) || n >= size - 0.5) report(key, `坐标 ${axis} 超出场景范围`);
      } else if (!integer(n, 0, size - 1)) report(key, `坐标 ${axis} 须为 0–${size - 1} 的整数`);
    }
  }

  function arrival(ids: string[], path: string, report: Report) {
    if (!within(ids.length, 1, 128)) report(path, "到场组须选择 1–128 枚玩家棋子");
    const seen = new Set<string>();
    ids.forEach((id, i) => {
      const field = `${path}[${i}]`;
      if (!validId(id, 96) || !playerIds.has(id)) report(field, "请选择存在且编号唯一的玩家棋子");
      else if (seen.has(id)) report(field, "到场组不能重复选择同一枚玩家棋子");
      seen.add(id);
    });
  }

  function action(a: Action, home: string, path: string, report: Report) {
    function pawn(id: string, field: string) {
      const source = owner(home, id, a.op === "move" ? a.scene : undefined);
      if (source === null) report(field, "其他场景中有多枚同编号棋子，无法确定目标");
      else if (!source || !validId(id, 96)) report(field, "请选择存在且编号有效的棋子");
    }
    if ("scene" in a) scene(a.scene, `${path}.scene`, report, 96);
    if ("id" in a) pawn(a.id, `${path}.id`);
    switch (a.op) {
      case "move":
        point(a.scene, a, path, report, "move");
        if (a.speed !== undefined && !within(a.speed, 0.25, 4))
          report(`${path}.speed`, "移动速度须为 0.25–4 倍");
        break;
      case "manage":
        if (a.remove && a.exhaust)
          report(`${path}.exhaust`, "移出棋子与耗尽移动额度不能在同一步执行");
        if (a.faction !== undefined && !named(a.faction, 24))
          report(`${path}.faction`, "阵营名称须为 1–24 个字符");
        if (a.controller != null && !validId(a.controller, 96))
          report(`${path}.controller`, "控制者编号无效");
        break;
      case "transfer": {
        const seen = new Set<string>();
        if (!within(a.ids.length, 1, 128)) report(`${path}.ids`, "请选择 1–128 枚棋子");
        a.ids.forEach((id, i) => {
          const field = `${path}.ids[${i}]`;
          pawn(id, field);
          if (seen.has(id)) report(field, "不能重复传送同一枚棋子");
          seen.add(id);
        });
        if (!named(a.group, 30) || a.group.length > 30)
          report(`${path}.group`, "集结点组名须为 1–30 个字符");
        else if (rooms.has(a.scene))
          transfers.push(() => {
            if (!groups.get(a.scene)?.has(a.group))
              report(`${path}.group`, "请先在目标场景或事件中设置同名集结点组");
          });
        break;
      }
      case "face":
        if (!integer(a.facing, 0, 3)) report(`${path}.facing`, "请选择有效朝向");
        break;
      case "cell":
        point(a.scene, a, path, report, "cell");
        if (a.kind === "spawn") groups.get(a.scene)?.add((a.group ?? "入口").trim());
        if (a.group !== undefined && !named(a.group, 30))
          report(`${path}.group`, "集结点组名须为 1–30 个字符");
        if (a.range !== undefined && !integer(a.range, 0, 64))
          report(`${path}.range`, "光源范围须为 0–64 格的整数");
        if (a.tile !== undefined && !integer(a.tile, 0, 799_999_999))
          report(`${path}.tile`, "摆件图块编号须为 0–799999999 的整数");
        else if (a.kind === "prop" && a.tile && hasTile && !hasTile(a.tile))
          report(`${path}.tile`, "摆件图块不存在，请检查图集或重新选择摆件");
        if ((a.kind === "private" || a.user !== undefined) && !validId(a.user ?? "", 96))
          report(`${path}.user`, "请指定有效的玩家编号");
        break;
      case "weather":
        if (a.durationMs !== undefined && !integer(a.durationMs, 50, 5_000))
          report(`${path}.durationMs`, "演出时长须为 50–5000 毫秒的整数");
        break;
      // Portal availability, occupancy, ownership and movement depend on preceding steps.
      case "portal":
      case "emotion":
        break;
    }
  }
  // Cross-event order is dynamic. Only flag a missing group if no step can create it.
  return {
    scene,
    point,
    arrival,
    action,
    owner,
    finish: () => transfers.forEach((check) => check()),
  };
}

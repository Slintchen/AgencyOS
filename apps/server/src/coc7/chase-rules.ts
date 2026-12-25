import { ApiError } from "../sdk/index.js";
import type {
  ChaseCommand,
  ChaseInput,
  ChaseNode,
  ChaseOption,
  ChaseStart,
  ChaseUnit,
  ChaseView,
} from "./chase-schema.js";

function invalid(message: string): never {
  throw new ApiError(400, "COC_CHASE_INPUT", message);
}
function forbidden(): never {
  throw new ApiError(403, "COC_CHASE_FORBIDDEN", "仅本桌守密人或相应角色本人可以操作。");
}
function missing(): never {
  throw new ApiError(404, "COC_CHASE_NOT_FOUND", "未找到对应的追逐单元、角色或建议。");
}
function conflict(message: string): never {
  throw new ApiError(409, "COC_CHASE_CONFLICT", message);
}

function route(finish: number, nodes: ChaseNode[]) {
  if (nodes.some((n) => n.at > finish) || new Set(nodes.map((n) => n.at)).size !== nodes.length)
    invalid("路线节点不得重叠或越过终点。");
  return structuredClone(nodes).sort((a, b) => a.at - b.at);
}

function deploy(c: ChaseView, inputs: ChaseInput[], options: ChaseOption[]) {
  const start = c.units.length;
  if (start + inputs.length > 24) invalid("追逐最多部署 24 个单元。");
  const keys = new Set(c.units.flatMap((u) => [u.driver, ...u.passengers].map((p) => p.key)));
  function person(key: string) {
    if (keys.has(key)) invalid("每个角色只能在追逐中出现一次。");
    keys.add(key);
    const { name } = options.find((o) => o.key === key) ?? missing();
    return { key, name, mine: false, used: false };
  }
  for (const input of inputs) {
    if (c.units.some((u) => u.id === input.id)) invalid("单元编号不得重复。");
    if (input.position > c.finish) invalid("起点不得越过终点。");
    if (input.kind === "foot" && input.passengers.length) invalid("徒步者不能搭载乘客。");
    c.units.push({
      ...input,
      driver: person(input.driver),
      passengers: input.passengers.map(person),
      speed: input.speed ?? input.mov,
      max: 0,
      actions: 0,
    });
  }
  recalculate(c);
  inputs.forEach(({ actions }, i) => {
    if (actions !== undefined) c.units[start + i].actions = actions;
  });
  c.current ??= c.order[0];
}

// Adjust the allowance, not the amount already spent. Only a new round refills everyone.
function recalculate(c: ChaseView) {
  c.order = [...c.units].sort((a, b) => b.dex - a.dex).map((u) => u.id);
  if (!c.units.length) {
    delete c.current;
    return;
  }
  const slowest = Math.min(...c.units.map((u) => u.speed));
  for (const u of c.units) {
    const max = 1 + u.speed - slowest;
    u.actions = Math.max(0, Math.min(100, u.actions + max - u.max));
    u.max = max;
  }
}

function newRound(c: ChaseView) {
  if (!c.units.length) conflict("暂无追逐单元，请先加入角色或由守密人直接裁定。");
  c.round++;
  c.current = c.order[0];
  for (const u of c.units) {
    u.actions = u.max;
    for (const p of u.passengers) p.used = false;
  }
  c.log.push(`第 ${c.round} 轮，已刷新行动点与乘客行动。`);
}

export function startChase(b: ChaseStart, options: ChaseOption[]): ChaseView {
  const c: ChaseView = {
    id: b.operationId,
    version: 0,
    status: "active",
    mode: b.mode,
    finish: b.finish,
    nodes: route(b.finish, b.nodes),
    units: [],
    round: 1,
    order: [],
    log: ["追逐开始。速度与后果仅供参考，守密人可随时调整、结束或转入战斗。"],
    pending: [],
  };
  deploy(c, b.units, options);
  return c;
}

function move(c: ChaseView, u: ChaseUnit, steps: number, bypass = false) {
  const guided = c.mode === "guided";
  if (guided && !u.actions) conflict("本轮行动点已用完。");
  const from = u.position;
  const end = Math.min(c.finish, from + (guided ? Math.min(steps, u.actions) : steps));
  const stop = guided && c.nodes.filter((n) => n.at > from && n.at <= end)[bypass ? 1 : 0];
  u.position = stop ? stop.at - 1 : end;
  if (guided) u.actions -= u.position - from;
  let text = `${u.label}：${from} → ${u.position}。`;
  if (stop)
    text += `前方${stop.kind === "barrier" ? "障碍" : "险情"}「${stop.label}」，可检定或跨越。`;
  if (u.position === c.finish) text += "已到终点，请守密人裁定。";
  if (c.units.some((other) => other.side !== u.side && other.position === u.position))
    text += "双方同格，可考虑截停或转入战斗。";
  c.log.push(text);
}

const advice = {
  shoot: "移动射击，可考虑颠簸惩罚",
  navigate: "领航，可考虑下次奖励骰",
  ram: "冲撞，可比较体格、护甲或驾驶检定",
  intercept: "截停，可考虑近战或对抗",
};

// The caller owns the active chase/version guard, roll outbox and resource journal.
export function stepChase(
  old: ChaseView,
  b: ChaseCommand,
  options: ChaseOption[],
  allowed: string[] | null,
  roll: (target: number) => { value: number; level: string },
): ChaseView {
  const c = structuredClone(old);
  const unit = (id?: string) => c.units.find((u) => u.id === id) ?? missing();
  const guided = c.mode === "guided";
  if (allowed !== null) {
    const actor =
      b.action === "propose"
        ? b.actor
        : b.action === "speed" || b.action === "move"
          ? unit(b.unitId).driver.key
          : b.action === "next"
            ? unit(c.current).driver.key
            : forbidden();
    if (!allowed.includes(actor)) forbidden();
  }
  if (guided && (b.action === "move" || b.action === "propose") && unit(b.unitId).id !== c.current)
    conflict("还未轮到该单元行动。");

  switch (b.action) {
    case "speed": {
      const u = unit(b.unitId);
      if (u.roll !== undefined) conflict("已检定速度，守密人可直接调整。");
      const driver = options.find((o) => o.key === u.driver.key) ?? missing();
      const target = driver[u.skill] ?? invalid("缺少速度检定所需数值，请由守密人手动调整。");
      const { value, level } = roll(target);
      u.roll = value;
      u.level = level;
      const delta = ["critical", "extreme"].includes(level)
        ? 1
        : ["failure", "fumble"].includes(level)
          ? -1
          : 0;
      u.speed = Math.max(1, u.mov + delta);
      recalculate(c);
      c.log.push(`${u.label} 速度检定 ${value}，建议 MOV ${u.mov} → ${u.speed}。`);
      break;
    }
    case "move":
      move(c, unit(b.unitId), b.steps, b.bypass);
      break;
    case "propose": {
      const u = unit(b.unitId);
      const actor = [u.driver, ...u.passengers].find((p) => p.key === b.actor) ?? missing();
      if (b.target) unit(b.target);
      if (c.pending.length >= 100) conflict("待裁定建议已达 100 条，请守密人先处理部分建议。");
      if (guided && actor === u.driver) {
        if (!u.actions) conflict("本轮行动点已用完。");
        u.actions--;
      } else if (guided) {
        if (actor.used) conflict("该乘客本轮已经行动。");
        actor.used = true;
      }
      const { unitId, kind, target, note } = b;
      c.pending.push({
        id: b.operationId,
        unitId,
        kind,
        actor: actor.key,
        ...(target && { target }),
        ...(note && { note }),
      });
      c.log.push(`${actor.name} 提出建议：${advice[kind]}。`);
      break;
    }
    case "resolve": {
      const p = c.pending.find((p) => p.id === b.pendingId) ?? missing();
      c.pending = c.pending.filter((a) => a !== p);
      c.log.push(
        `守密人${b.accept ? "确认" : "驳回"}了${unit(p.unitId).label}的建议：${advice[p.kind]}。${b.note ?? ""}`,
      );
      break;
    }
    case "effect": {
      const actor =
        c.units.flatMap((u) => [u.driver, ...u.passengers]).find((p) => p.key === b.actor) ??
        missing();
      c.log.push(`守密人确认了${actor.name}的追逐后果。`);
      break;
    }
    case "adjust": {
      const u = unit(b.unitId);
      if (b.position !== undefined) {
        if (b.position > c.finish) invalid("位置不得越过终点。");
        u.position = b.position;
      }
      if (b.speed !== undefined) u.speed = b.speed;
      if (b.dex !== undefined) u.dex = b.dex;
      recalculate(c);
      if (b.actions !== undefined) u.actions = b.actions;
      c.log.push(`守密人调整了${u.label}。`);
      break;
    }
    case "add":
      deploy(c, [b.unit], options);
      c.log.push(`${b.unit.label}加入追逐。`);
      break;
    case "remove": {
      const u = unit(b.unitId);
      const next = c.order[c.order.indexOf(u.id) + 1];
      c.units = c.units.filter((other) => other !== u);
      c.pending = c.pending.filter((p) => p.unitId !== u.id && p.target !== u.id);
      recalculate(c);
      c.log.push(`${u.label}离开追逐。`);
      if (u.id === c.current) {
        if (next) c.current = next;
        else newRound(c);
      }
      break;
    }
    case "route":
      if (c.units.some((u) => u.position > b.finish)) invalid("已有单元超过新终点，请先调整位置。");
      c.finish = b.finish;
      c.nodes = route(b.finish, b.nodes);
      c.log.push("守密人调整了路线。");
      break;
    case "mode":
      c.mode = b.mode;
      c.log.push(`守密人切换到${b.mode === "guided" ? "规则辅助" : "纯口述"}。`);
      break;
    case "next": {
      const next = c.order[c.order.indexOf(unit(c.current).id) + 1];
      if (!next) newRound(c);
      else {
        c.current = next;
        c.log.push(`轮到${unit(next).label}行动。`);
      }
      break;
    }
    case "round":
      newRound(c);
      break;
    case "end":
      c.status = "ended";
      c.pending = [];
      delete c.current;
      c.log.push("守密人结束追逐，未裁定的建议已清空。");
      break;
  }
  c.version++;
  c.log = c.log.slice(-40);
  return c;
}

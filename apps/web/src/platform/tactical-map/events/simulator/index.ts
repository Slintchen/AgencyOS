import { updateRoom, type Project } from "../../scenes";
import { variableRef, type Book, type Step, type Trace } from "../types";
import { formatOffsetTime } from "../variables/model";
import { applyAction, refreshMovement } from "./actions";
import { across, addStandIn, interactions, isPlayer, nearby } from "./navigation";
import { fork, record, room, script, type Command, type Simulation } from "./state";
import { assign, enqueue, matches, operate, signal } from "./triggers";

export type { Command, Simulation } from "./state";
export { isExhausted } from "./actions";
export { approach, nearby } from "./navigation";

const errorText = (e: unknown) => (e instanceof Error ? e.message : "试跑失败");

function enter(s: Simulation) {
  const { id, run } = room(s);
  record(s, `进入 ${run.name}`);
  if (run.pawns.some(isPlayer)) signal(s, { type: "enter_scene", scene: id });
}

/** Start from the authored map, not a previous test run. All clocks come from the caller. */
export function startSimulation(
  project: Project,
  book: Book,
  now: number,
  player = false,
): Simulation {
  const s: Simulation = {
    project: {
      ...project,
      rooms: project.rooms.map((r) => ({ ...r, run: { ...r.history.scene } })),
    },
    book,
    player,
    round: 0,
    values: {},
    locked: false,
    queue: [],
    trace: [],
    log: [],
    fired: new Set(),
    groups: new Set(),
    chain: new Set(),
    steps: 0,
    animation: 0,
  };
  try {
    addStandIn(s);
    enter(s);
    assign(s, { variable: "round" }, s.round);
    assign(s, { variable: "current_time" }, formatOffsetTime(now, book.utcOffsetMinutes));
    for (const v of book.variables) assign(s, variableRef(v), v.initialValue);
  } catch (e) {
    record(s, errorText(e), { status: "error" });
    s.queue.length = 0;
  }
  return drain(s, now);
}

function finishStep(s: Simulation, status: Trace["status"], message: string) {
  const run = s.active!;
  record(s, message, { eventId: run.eventId, stepId: run.step!.id, status });
  run.step = undefined;
  run.waitUntil = undefined;
  run.remainingMs = undefined;
}

function execute(s: Simulation, step: Step, now: number) {
  const run = s.active!;
  const trace = { eventId: run.eventId, stepId: step.id, status: "active" } as const;
  switch (step.kind) {
    case "presentation":
      if (run.skip) finishStep(s, "skipped", "跳过对白");
      else record(s, step.text, trace);
      break;
    case "wait":
      if (run.skip) finishStep(s, "skipped", "跳过等待");
      else {
        run.waitUntil = now + step.durationMs;
        record(s, `等待 ${step.durationMs} 毫秒`, trace);
      }
      break;
    case "action":
      finishStep(s, "skipped", `模块动作 ${step.action} 仅作提示，本机不结算规则`);
      break;
    case "variable":
      finishStep(s, "done", operate(s, step, step.operation));
      break;
    case "condition": {
      const index = step.branches.findIndex((b) => matches(s, b.condition));
      const branch = index === -1 ? step.else : step.branches[index];
      if (branch) run.pending.unshift(...branch.steps);
      finishStep(
        s,
        "done",
        index >= 0 ? `命中第 ${index + 1} 个分支` : branch ? "进入否则分支" : "无匹配分支",
      );
      break;
    }
    case "tactical_action": {
      const { message, delay } = applyAction(s, step.action, script(s, run.eventId).home, run.skip);
      if (delay && run.pending.length) {
        run.waitUntil = now + delay;
        record(s, message, trace);
      } else finishStep(s, "done", message);
    }
  }
}

// Run FIFO until the next user/timer boundary. Never hold a Promise, timer, DOM
// object or mutable cursor outside the snapshot; resets discard every pending step.
function drain(s: Simulation, now: number) {
  while (s.active || s.queue.length) {
    if (!s.active) {
      const job = s.queue.shift()!;
      const event = script(s, job.eventId);
      s.active = {
        ...job,
        pending: event.steps.slice(),
        paused: false,
        skip: s.player && !job.visible,
      };
      record(s, `${event.title} · ${job.reason}`, { eventId: event.id, status: "active" });
    }
    const run = s.active;
    const event = script(s, run.eventId);
    if (run.paused) break;
    if (run.step) {
      if (run.waitUntil === undefined || now < run.waitUntil) break;
      finishStep(s, "done", run.step.kind === "wait" ? "等待结束" : "移动完成");
    }
    run.step = run.pending.shift();
    if (!run.step) {
      record(s, `${event.title} · 完成`, { eventId: event.id, status: "done" });
      s.active = undefined;
      continue;
    }
    try {
      if (++s.steps > 1024) {
        s.queue.length = 0;
        throw Error("连锁执行超过 1024 步，已停止。请检查事件循环");
      }
      execute(s, run.step, now);
    } catch (e) {
      finishStep(s, "error", errorText(e));
      record(s, `${event.title} · 已中止`, { eventId: event.id, status: "error" });
      s.active = undefined;
    }
  }
  if (!s.active) {
    s.chain.clear();
    s.steps = 0;
  }
  s.locked = !!s.active && !s.active.paused && !!script(s, s.active.eventId).lockMovement;
  return s;
}

function handle(s: Simulation, cmd: Command, now: number) {
  const run = s.active;
  const current = s.project.active;
  switch (cmd.type) {
    case "tick":
      return;
    case "advance":
      if (run?.step?.kind === "presentation" && !run.paused) finishStep(s, "done", "对白结束");
      return;
    case "pause":
      if (!run || run.paused) return;
      run.paused = true;
      if (run.waitUntil !== undefined) run.remainingMs = Math.max(0, run.waitUntil - now);
      run.waitUntil = undefined;
      record(s, "暂停事件");
      return;
    case "resume":
      if (!run?.paused) return;
      run.paused = false;
      if (run.remainingMs !== undefined) run.waitUntil = now + run.remainingMs;
      record(s, "继续事件");
      return;
    case "skip":
      if (!run) return;
      run.skip = true;
      run.paused = false;
      if (run.step?.kind === "tactical_action") finishStep(s, "done", "略过移动动画");
      else if (run.step) finishStep(s, "skipped", "跳过演出，继续结算状态");
      return;
    case "manual":
    case "preview": {
      const event = script(s, cmd.eventId);
      if (cmd.type === "manual" && !event.triggers.some((t) => t.type === "manual"))
        throw Error("该事件没有手动触发器");
      if (!enqueue(s, event, cmd.type === "manual" ? "手动触发" : "单独试演"))
        record(s, `${event.title} · 已触发或互斥组已锁定`);
      return;
    }
    case "interact": {
      // No hint for a host-only trigger, but an intentional blind interaction still
      // applies its state changes without exposing the script or its dialogue.
      const event =
        nearby(s, cmd.id).find((e) => !cmd.eventId || cmd.eventId === e.id) ??
        (s.player && !cmd.eventId ? interactions(s, cmd.id)[0] : undefined);
      if (!event) throw Error("附近没有可交互的事件");
      enqueue(s, event, "主动交互");
      return;
    }
    case "set":
      record(s, operate(s, cmd.ref, { type: "set", value: cmd.value }));
      return;
    case "round": {
      const round = cmd.round ?? s.round + 1;
      if (!Number.isSafeInteger(round) || round <= s.round || round > 100_000)
        throw Error("请输入更大的回合数（最多 100000）");
      s.round = round;
      refreshMovement(s);
      record(s, `第 ${round} 回合`);
      assign(s, { variable: "round" }, round);
      signal(s, { type: "round", round });
      return;
    }
    case "move":
    case "cross":
    case "portal": {
      if (s.locked) throw Error("事件执行中，移动已锁定");
      const result = applyAction(
        s,
        cmd.type === "portal"
          ? { op: "portal", id: cmd.id }
          : {
              op: "move",
              id: cmd.id,
              scene: current,
              ...(cmd.type === "move" ? cmd.to : across(s, cmd.id)),
            },
      );
      record(s, result.message);
      return;
    }
    case "free":
      s.project = updateRoom(s.project, current, (r) => ({ ...r, free: cmd.free }));
      return;
    case "roster":
      s.project = updateRoom(s.project, current, (r) => ({
        ...r,
        run: { ...r.run!, pawns: cmd.scene.pawns.slice() },
      }));
  }
}

export function simulate(state: Simulation, cmd: Command, now: number): Simulation {
  // Browsing is just a camera change. It must not consume an arrival, advance a
  // waiting event or reserve a branch that belongs to an actual crossing.
  if (cmd.type === "scene") {
    if (cmd.scene === state.project.active) return state;
    const target = state.project.rooms.find((r) => r.id === cmd.scene);
    if (target?.run) return { ...state, project: { ...state.project, active: target.id } };
    const invalid = fork(state);
    record(invalid, `找不到试跑场景：${cmd.scene}`, { status: "error" });
    return invalid;
  }
  const s = fork(state);
  try {
    assign(s, { variable: "current_time" }, formatOffsetTime(now, s.book.utcOffsetMinutes));
    handle(s, cmd, now);
  } catch (e) {
    record(s, errorText(e), { status: "error" });
  }
  return drain(s, now);
}

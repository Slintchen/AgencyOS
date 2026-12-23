import { cell, corridor } from "../events/samples/rooms";
import type { Action, Step } from "../events/types";
import { publishScene } from "../publication";
import { makeRoom } from "../scenes";
import type { TacticalSetup } from "./types";

const act = (id: string, action: Action): Step => ({ id, kind: "tactical_action", action });
const wait = (id: string, durationMs: number): Step => ({ id, kind: "wait", durationMs });

// Only built-in tiles and costumes. No editor storage, canvas, network, or table IDs.
export function jailSetup(): TacticalSetup {
  const hall = corridor();
  hall.pawns = hall.pawns.filter((pawn) => !pawn.player);
  hall.pawns[0].sprite = "pack1:agencyos-64px:标准:body1.top2.hair1.hat1:.5a3a22....";
  const jail = cell();
  jail.spawns = [
    { x: 4, y: 4, group: "牢房内" },
    { x: 4, y: 5, group: "牢房内" },
  ];
  // Approach along the bars, facing north, then visibly turn west to address both players.
  jail.pawns[0].x = 7;
  const rooms = [makeRoom(hall, "corridor"), makeRoom(jail, "cell")];
  return {
    scenes: rooms.map((room) => publishScene({ active: "corridor", rooms }, room)),
    slots: [
      { id: "hero", name: "调查员", scene: "corridor", x: 3, y: 4 },
      { id: "ally", name: "同行者", scene: "corridor", x: 5, y: 4 },
    ],
    utcOffsetMinutes: 480,
    variables: [
      { id: "wake_count", name: "牢房醒来次数", type: "int", scope: "global", initialValue: 0 },
    ],
    events: [
      {
        id: "enter-cell",
        title: "押入牢房",
        lockMovement: true,
        audience: { kind: "host" },
        triggers: [{ id: "send-to-cell", type: "manual" }],
        secretNotes: "两人一同落地后，才确定谁能看到牢房里的演出。",
        steps: [
          act("imprison", {
            op: "transfer",
            scene: "cell",
            group: "牢房内",
            ids: ["hero", "ally"],
          }),
        ],
      },
      {
        id: "wake-up",
        title: "铁门后的脚步",
        lockMovement: true,
        audience: { kind: "witnesses", scene: "cell", x: 4, y: 4 },
        triggers: [{ id: "arrived", type: "enter_scene", scene: "cell", ids: ["hero", "ally"] }],
        secretNotes: "看守知道钟楼的暗号。这里仅耗尽本回合沙盘移动额度，不改人物卡。",
        steps: [
          act("fall-hero", { op: "manage", id: "hero", override: true, exhaust: true }),
          act("fall-ally", { op: "manage", id: "ally", override: true, exhaust: true }),
          {
            id: "count-wake",
            kind: "variable",
            variable: "wake_count",
            operation: { type: "add", amount: 1 },
          },
          wait("settle", 600),
          act("dim", {
            op: "weather",
            scene: "cell",
            weather: "clear",
            effect: "fade",
            durationMs: 950,
          }),
          act("show-guard", { op: "manage", id: "guard", hidden: false }),
          wait("wake-beat", 800),
          act("guard-enters", { op: "move", id: "guard", scene: "cell", x: 7, y: 4, speed: 0.75 }),
          wait("listen", 180),
          act("turn-to-cell", { op: "face", id: "guard", facing: 1 }),
          wait("look", 320),
          {
            id: "jailer",
            kind: "presentation",
            text: "冰冷的石砖贴着脸颊。靴声在铁栏旁停住，看守转过身，压低了声音。\n看守：别出声。等钟楼敲三下，我会把钥匙从门底推进来。",
          },
        ],
      },
    ],
  };
}

import { makeRoom, type Project } from "../../scenes";
import type { Action, Book, Script, Step } from "../types";
import { blood, chandelier } from "./props";
import { cell, corridor, escapeHall, study } from "./rooms";

export { eventSheets } from "./props";

const act = (id: string, action: Action): Step => ({ id, kind: "tactical_action", action });
const wait = (id: string, durationMs: number): Step => ({ id, kind: "wait", durationMs });

function corridorEvents(): Script[] {
  const home = "corridor";
  const crossing = { variable: "crossed", scene: home };
  return [
    {
      id: "midline",
      home,
      title: "长廊中线",
      once: true,
      audience: { kind: "host" },
      triggers: [2, 3, 4, 5, 6].map((y) => ({
        id: `line-${y}`,
        type: "enter_zone",
        x: 12,
        y,
        radius: 0,
        scene: home,
      })),
      steps: [
        { id: "cross", kind: "variable", ...crossing, operation: { type: "set", value: true } },
      ],
    },
    {
      id: "chandelier",
      home,
      title: "吊灯坠落",
      once: true,
      audience: { kind: "scene", scene: home },
      triggers: [{ id: "watch-crossing", type: "manual" }],
      binding: {
        kind: "watch",
        condition: { op: "compare", ...crossing, comparator: "eq", value: true },
      },
      steps: [
        act("drop", { op: "cell", scene: home, x: 16, y: 4, kind: "prop", tile: chandelier }),
      ],
    },
    {
      id: "night-watch",
      home,
      title: "守夜人",
      once: false,
      audience: { kind: "witnesses", scene: home, x: 6, y: 3 },
      triggers: [{ id: "talk", type: "manual" }],
      binding: { kind: "interact", point: { x: 6, y: 3 }, pawnId: "watcher", range: 1 },
      secretNotes: "靠近守夜人后交互。木门是可移除的摆件，不改变阻挡层。",
      steps: [
        {
          id: "warning",
          kind: "presentation",
          text: "守夜人：别踩那条金线。上一个走到长廊中央的人……没能躲开。\n我替你把尽头的木门打开。",
        },
        act("open-door", { op: "cell", scene: home, x: 24, y: 4, kind: "prop", tile: 0 }),
        {
          id: "met",
          kind: "variable",
          variable: "met_watcher",
          operation: { type: "set", value: true },
        },
      ],
    },
  ];
}

function cellEvents(): Script[] {
  return [
    {
      id: "enter-cell",
      home: "cell",
      title: "传送至牢房",
      once: true,
      audience: { kind: "host" },
      triggers: [{ id: "send-to-cell", type: "manual" }],
      secretNotes: "手动运行，将长廊的调查员传送到牢房内，触发「牢房醒来」。",
      steps: [act("imprison", { op: "transfer", scene: "cell", group: "牢房内", ids: ["hero"] })],
    },
    {
      id: "wake-up",
      home: "cell",
      title: "牢房醒来",
      once: false,
      lockMovement: true,
      audience: { kind: "witnesses", scene: "cell", x: 4, y: 4 },
      triggers: [{ id: "on-teleport", type: "teleport" }],
      secretNotes: "传送后先检查牢房里是否有玩家。行动点归零仅演示本机地图变量，不修改角色卡。",
      steps: [
        {
          id: "cell-occupied",
          kind: "condition",
          branches: [
            {
              id: "in-cell",
              condition: {
                op: "all",
                conditions: [
                  { op: "players_in_scene", scene: "cell" },
                  {
                    op: "compare",
                    scene: "cell",
                    variable: "awakened",
                    comparator: "eq",
                    value: false,
                  },
                ],
              },
              steps: [
                {
                  id: "wake-once",
                  kind: "variable",
                  scene: "cell",
                  variable: "awakened",
                  operation: { type: "set", value: true },
                },
                act("fall", { op: "manage", id: "hero", override: true }),
                {
                  id: "spend-actions",
                  kind: "variable",
                  scene: "cell",
                  variable: "hero_actions",
                  operation: { type: "set", value: 0 },
                },
                act("dim", { op: "weather", scene: "cell", weather: "clear", effect: "fade" }),
                wait("wake-beat", 450),
                act("show-guard", { op: "manage", id: "guard", hidden: false }),
                act("guard-enters", { op: "move", id: "guard", scene: "cell", x: 7, y: 4 }),
                act("turn-to-cell", { op: "face", id: "guard", facing: 1 }),
                {
                  id: "jailer",
                  kind: "presentation",
                  text: "你躺在冰冷的石板上，视野的边缘一片昏暗。看守走到铁栏前，转身看着你。\n看守：总算醒了。说吧，昨晚你在书房看见了谁？",
                },
              ],
            },
          ],
        },
      ],
    },
  ];
}

function crimeScene(scene: "study" | "aftermath"): Step[] {
  return [
    act(`${scene}-down`, { op: "manage", id: "victim", override: true }),
    act(`${scene}-blood-a`, { op: "cell", scene, x: 9, y: 7, kind: "prop", tile: blood }),
    act(`${scene}-blood-b`, { op: "cell", scene, x: 10, y: 6, kind: "prop", tile: blood }),
    {
      id: `${scene}-record`,
      kind: "variable",
      variable: "case_happened",
      operation: { type: "set", value: true },
    },
  ];
}

// Based on examples/tactical-events/victorian-study-cutscene. The EVT-02
// acceptance boundary is the start of round 20, not the end of that round.
function studyEvents(): Script[] {
  const home = "study";
  return [
    {
      id: "enter-study",
      home,
      title: "推门进书房",
      once: true,
      audience: { kind: "host" },
      triggers: [{ id: "open-study", type: "manual" }],
      secretNotes:
        "先将沙盘设到第 19 回合，再手动运行以目击凶案。重置试跑后改为第 20 回合，推门时就只剩事后现场。",
      steps: [
        act("stand-up", { op: "manage", id: "hero", override: null }),
        {
          id: "check-round",
          kind: "condition",
          branches: [
            {
              id: "in-time",
              condition: { op: "compare", variable: "round", comparator: "lt", value: 20 },
              steps: [
                act("arrive-early", {
                  op: "transfer",
                  scene: home,
                  group: "书房入口",
                  ids: ["hero"],
                }),
              ],
            },
          ],
          else: {
            id: "too-late",
            steps: [
              act("arrive-late", {
                op: "transfer",
                scene: "aftermath",
                group: "书房入口",
                ids: ["hero"],
              }),
            ],
          },
        },
      ],
    },
    {
      id: "witness",
      home,
      title: "目击凶案 · 第 20 回合前",
      branchGroup: "study-case",
      lockMovement: true,
      audience: { kind: "witnesses", scene: home, x: 9, y: 6 },
      triggers: [{ id: "on-entry", type: "enter_scene", scene: home }],
      steps: [
        {
          id: "entered-study",
          kind: "condition",
          branches: [
            {
              id: "present",
              condition: { op: "players_in_scene", scene: home },
              steps: [
                {
                  id: "check-case",
                  kind: "condition",
                  branches: [
                    {
                      id: "still-time",
                      condition: {
                        op: "compare",
                        variable: "case_happened",
                        comparator: "eq",
                        value: false,
                      },
                      steps: [
                        wait("settle", 320),
                        act("approach", { op: "move", id: "suspect", scene: home, x: 8, y: 6 }),
                        act("flash", {
                          op: "weather",
                          scene: home,
                          weather: "clear",
                          effect: "flash",
                          durationMs: 200,
                        }),
                        wait("flash-beat", 220),
                        ...crimeScene(home),
                        wait("victim-beat", 550),
                        act("flee", {
                          op: "move",
                          id: "suspect",
                          scene: home,
                          x: 15,
                          y: 6,
                          speed: 2,
                        }),
                        act("side-door", { op: "portal", id: "suspect" }),
                        {
                          id: "witness-account",
                          kind: "presentation",
                          text: "两人在壁炉前扭打。寒光一闪，书房主人倒在地毯上，再也没有动。黑衣人冲出侧门。",
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: "timeout",
      home,
      title: "无人目击 · 第 20 回合起",
      branchGroup: "study-case",
      audience: { kind: "host" },
      triggers: [{ id: "deadline", type: "round", round: 20 }],
      steps: [
        act("escaped", { op: "transfer", scene: "escape", group: "侧门外", ids: ["suspect"] }),
        act("transfer-victim", {
          op: "transfer",
          scene: "aftermath",
          group: "倒地位置",
          ids: ["victim"],
        }),
        ...crimeScene("aftermath"),
      ],
    },
    {
      id: "discover",
      home: "aftermath",
      title: "迟到的调查员",
      lockMovement: true,
      audience: { kind: "witnesses", scene: "aftermath", x: 9, y: 6 },
      triggers: [{ id: "see-body", type: "enter_scene", scene: "aftermath" }],
      steps: [
        act("look-up", { op: "face", id: "hero", facing: 3 }),
        wait("discovery", 380),
        act("shock", { op: "emotion", id: "hero", icon: "!", jump: true }),
        wait("land", 500),
        act("rush", { op: "move", id: "hero", scene: "aftermath", x: 8, y: 6, speed: 2 }),
        act("face-victim", { op: "face", id: "hero", facing: 2 }),
        wait("inspect", 650),
        act("clear-shock", { op: "emotion", id: "hero", icon: "" }),
        {
          id: "silence",
          kind: "presentation",
          text: "书房里只剩落地钟的滴答声。主人已经没有了呼吸，侧门还开着。",
        },
      ],
    },
  ];
}

export function eventSample(): Project {
  const book: Book = {
    utcOffsetMinutes: 480,
    variables: [
      {
        id: "crossed",
        name: "越过中线",
        scope: "scene",
        scene: "corridor",
        type: "boolean",
        initialValue: false,
      },
      {
        id: "met_watcher",
        name: "已见守夜人",
        scope: "global",
        type: "boolean",
        initialValue: false,
      },
      {
        id: "awakened",
        name: "已在牢房醒来",
        scope: "scene",
        scene: "cell",
        type: "boolean",
        initialValue: false,
      },
      {
        id: "hero_actions",
        name: "调查员本回合行动点（演示）",
        scope: "scene",
        scene: "cell",
        type: "int",
        initialValue: 1,
      },
      {
        id: "case_happened",
        name: "案件已发生",
        scope: "global",
        type: "boolean",
        initialValue: false,
      },
    ],
    events: [...corridorEvents(), ...cellEvents(), ...studyEvents()],
  };
  return {
    active: "corridor",
    book,
    rooms: [
      makeRoom(corridor(), "corridor"),
      makeRoom(cell(), "cell"),
      makeRoom(study(false), "study"),
      makeRoom(study(true), "aftermath"),
      makeRoom(escapeHall(), "escape"),
    ],
  };
}

/**
 * Official AgencyOS tactical event-chain example:
 * "Victorian Study Cutscene — Witness Crime (Round <= 20) vs. Aftermath Shock (Round > 20)"
 *
 * Demonstrates:
 * - Global variables (`case_happened`, `event_played`) + built-in `round`
 * - `round` trigger (round >= 21 sets `case_happened = true`)
 * - Door (`portal`) traversal into a scene triggering `enter_scene`
 * - `lockMovement: true` holding non-host player movement during cutscene playback
 * - Automatic post-move walk-animation pacing + `move.speed` (2x sprint escape & rush to body)
 * - Full-screen white fade flash (`weather.effect = "flash"`, `durationMs: 200`)
 * - AgencyOS-64px pawns with native downed sprite frame + custom pixel blood pool prop
 * - RPG shock hop + overhead `!` emotion bubble (`emotion` with `jump: true`)
 *
 * Run directly against a local AgencyOS server:
 *   AGENCY_URL=http://127.0.0.1:3001 \
 *   AGENCY_GM_EMAIL=... AGENCY_GM_PASSWORD=... \
 *   AGENCY_PLAYER_EMAIL=... AGENCY_PLAYER_PASSWORD=... \
 *   node examples/tactical-events/victorian-study-cutscene/victorian-study-cutscene.mjs
 */

import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";

export const BLOOD_TILE = 101;
const PERIOD_SLOT = 10017;
const STRIDE = 4096;

export const AGENCYOS_64PX_SPRITES = {
  investigator: "pack1:agencyos-64px:标准:body1.top2.hair1.hat1:.5a3a22....",
  suspect: "pack1:agencyos-64px:标准:body1.top5.hair2.cloak1:.1c1e26...1b1e26.",
  victim: "pack1:agencyos-64px:标准:body1.top3.hair4.glasses1:.6e4730....",
};

/** Generates a 32x32 transparent pixel-art blood pool PNG data URL for dynamic prop placement. */
export function makeBloodPoolPng() {
  const w = 32;
  const h = 32;
  const rgba = Buffer.alloc(w * h * 4, 0);
  const setPx = (x, y, r, g, b, a) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4;
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = a;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x - 15.5) / 11.5;
      const dy = (y - 16.5) / 9.2;
      const wobble =
        0.16 * Math.sin(x * 0.55 + y * 0.3) +
        0.12 * Math.cos(x * 0.35 - y * 0.6) +
        0.08 * Math.sin((x + y) * 0.7);
      const d = dx * dx + dy * dy + wobble;
      if (d < 0.78) {
        if (d < 0.32) setPx(x, y, 108, 12, 18, 245);
        else if (d < 0.58) setPx(x, y, 148, 18, 26, 238);
        else setPx(x, y, 178, 28, 34, 210);
      }
    }
  }
  for (const [x, y] of [
    [12, 13],
    [13, 13],
    [11, 14],
    [18, 15],
  ])
    setPx(x, y, 215, 72, 76, 225);
  for (const [cx, cy, r] of [
    [5, 11, 1.4],
    [27, 14, 1.6],
    [24, 24, 1.5],
    [8, 25, 1.3],
    [26, 8, 1.1],
  ]) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (Math.hypot(x - cx, y - cy) <= r) setPx(x, y, 152, 20, 26, 225);
      }
    }
  }

  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, "ascii");
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

const at = (m, x, y) => y * m.width + x;

function fillRect(m, layer, x0, y0, w, h, tile) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) m[layer][at(m, x, y)] = tile;
}

function putObj(m, x, y, tile, block = true) {
  const i = at(m, x, y);
  m.objects[i] = tile;
  m.blocked[i] = block ? 1 : 0;
}

function putCarpet9(m, x0, y0, w, h) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const col = x === x0 ? 0 : x === x0 + w - 1 ? 2 : 1;
      const row = y === y0 ? 0 : y === y0 + h - 1 ? 2 : 1;
      m.rugs[at(m, x, y)] = 41 + row * 3 + col;
    }
  }
}

function putPeriodFurniture(m, itemX, itemY, w, h, destX, destY) {
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      const tile = PERIOD_SLOT * STRIDE + (itemY + dy) * 16 + (itemX + dx) + 1;
      const i = at(m, destX + dx, destY + dy);
      m.objects[i] = tile;
      m.blocked[i] = 1;
    }
  }
}

function makeScene(id, name, width, height, bloodPng) {
  const n = width * height;
  return {
    id,
    name,
    width,
    height,
    ground: Array(n).fill(1),
    rugs: Array(n).fill(0),
    objects: Array(n).fill(0),
    props: Array(n).fill(0),
    blocked: Array(n).fill(0),
    lights: [],
    portals: [],
    spawns: [],
    pictures: { [String(BLOOD_TILE)]: bloodPng },
  };
}

function buildCorridorScene(bloodPng) {
  const m = makeScene("scene-corridor", "庄园二楼 · 走廊门厅", 15, 11, bloodPng);
  fillRect(m, "ground", 0, 0, 15, 11, 3);
  fillRect(m, "ground", 1, 1, 13, 9, 2);
  fillRect(m, "ground", 2, 2, 11, 7, 1);
  putCarpet9(m, 6, 2, 3, 7);

  for (let x = 0; x < 15; x++) {
    putObj(m, x, 0, 14, true);
    putObj(m, x, 10, 11, true);
  }
  for (let y = 1; y < 10; y++) {
    putObj(m, 0, y, 14, true);
    putObj(m, 14, y, 14, true);
  }
  const northWall = [11, 12, 50, 40, 11, 40, 39, 40, 11, 40, 50, 12, 11];
  northWall.forEach((tile, idx) => putObj(m, 1 + idx, 1, tile, tile !== 39));
  putObj(m, 3, 10, 12, true);
  putObj(m, 5, 10, 40, true);
  putObj(m, 9, 10, 40, true);
  putObj(m, 11, 10, 12, true);
  putObj(m, 7, 10, 15, false);

  putPeriodFurniture(m, 7, 0, 1, 2, 2, 2);
  putPeriodFurniture(m, 10, 0, 1, 2, 4, 2);
  putPeriodFurniture(m, 5, 0, 1, 2, 10, 2);
  putPeriodFurniture(m, 0, 0, 1, 2, 12, 2);
  putObj(m, 1, 5, 21, true);
  putObj(m, 13, 5, 21, true);
  putObj(m, 1, 8, 21, true);
  putObj(m, 13, 8, 21, true);
  putObj(m, 2, 7, 29, true);
  putObj(m, 12, 7, 29, true);

  m.lights = [
    { x: 7, y: 2, range: 6, angle: 360, facing: 0, on: true },
    { x: 4, y: 5, range: 4, angle: 360, facing: 0, on: true },
    { x: 10, y: 5, range: 4, angle: 360, facing: 0, on: true },
  ];
  m.portals = [
    {
      kind: "door",
      name: "推开书房大门（进入案发现场）",
      x: 7,
      y: 1,
      target: "scene-study",
      to: { x: 7, y: 9 },
    },
  ];
  m.spawns = [{ x: 7, y: 6, group: "走廊入口" }];
  m.weather = "clear";
  return m;
}

function buildStudyScene(id, name, bloodPng, aftermath) {
  const m = makeScene(id, name, 16, 12, bloodPng);
  fillRect(m, "ground", 0, 0, 16, 12, 2);
  fillRect(m, "ground", 2, 2, 12, 8, 1);
  putCarpet9(m, 4, 4, 8, 5);

  for (let x = 0; x < 16; x++) {
    putObj(m, x, 0, 14, true);
    putObj(m, x, 11, 11, true);
  }
  for (let y = 1; y < 11; y++) {
    putObj(m, 0, y, 11, true);
    putObj(m, 15, y, 11, true);
  }
  putObj(m, 1, 0, 11, true);
  putObj(m, 5, 0, 40, true);
  putObj(m, 10, 0, 40, true);
  putObj(m, 14, 0, 11, true);
  putObj(m, 0, 3, 40, true);
  putObj(m, 0, 6, 12, true);
  putObj(m, 0, 9, 40, true);
  putObj(m, 15, 3, 40, true);
  putObj(m, 15, 6, 39, false);
  putObj(m, 15, 9, 40, true);
  putObj(m, 3, 11, 12, true);
  putObj(m, 5, 11, 40, true);
  putObj(m, 7, 11, 39, false);
  putObj(m, 9, 11, 40, true);
  putObj(m, 12, 11, 12, true);

  putPeriodFurniture(m, 0, 0, 1, 2, 1, 1);
  putPeriodFurniture(m, 0, 0, 1, 2, 2, 1);
  putPeriodFurniture(m, 11, 0, 2, 2, 3, 1);
  putPeriodFurniture(m, 3, 0, 2, 2, 7, 1);
  putPeriodFurniture(m, 7, 0, 1, 2, 10, 1);
  putPeriodFurniture(m, 0, 0, 1, 2, 12, 1);
  putPeriodFurniture(m, 10, 0, 1, 2, 13, 1);
  putPeriodFurniture(m, 1, 0, 2, 2, 1, 4);
  putPeriodFurniture(m, 6, 0, 1, 2, 1, 6);
  putPeriodFurniture(m, 5, 0, 1, 2, 14, 2);
  putObj(m, 1, 10, 21, true);
  putObj(m, 14, 10, 21, true);
  putObj(m, 13, 9, 25, true);

  m.lights = [
    { x: 7, y: 3, range: 6, angle: 360, facing: 0, on: true },
    { x: 2, y: 5, range: 4, angle: 360, facing: 0, on: true },
    { x: 12, y: 6, range: 4, angle: 360, facing: 0, on: true },
  ];
  m.portals = [
    {
      kind: "door",
      name: "退回二楼走廊",
      x: 7,
      y: 11,
      target: "scene-corridor",
      to: { x: 7, y: 2 },
    },
    {
      kind: "door",
      name: "暗门密道",
      x: 15,
      y: 6,
      target: "scene-escape",
      to: { x: 2, y: 4 },
    },
  ];
  m.spawns = [{ x: 7, y: 9, group: "书房入口" }];

  if (aftermath) {
    m.props[at(m, 9, 7)] = BLOOD_TILE;
    m.props[at(m, 10, 6)] = BLOOD_TILE;
    m.weather = "dust";
    m.pawns = [
      {
        name: "受害者（已倒地）",
        x: 9,
        y: 6,
        portrait: 1,
        hidden: false,
        sprite: AGENCYOS_64PX_SPRITES.victim,
        down: true,
      },
    ];
  } else {
    m.weather = "clear";
    m.pawns = [
      {
        name: "嫌疑人（黑衣人）",
        x: 5,
        y: 4,
        portrait: 2,
        hidden: false,
        sprite: AGENCYOS_64PX_SPRITES.suspect,
        down: false,
      },
      {
        name: "受害者（书房主人）",
        x: 9,
        y: 6,
        portrait: 1,
        hidden: false,
        sprite: AGENCYOS_64PX_SPRITES.victim,
        down: false,
      },
    ];
  }
  return m;
}

function buildEscapeScene(bloodPng) {
  const m = makeScene("scene-escape", "书房暗门 · 石砖密道", 12, 8, bloodPng);
  fillRect(m, "ground", 0, 0, 12, 8, 3);
  for (let x = 0; x < 12; x++) {
    putObj(m, x, 0, 14, true);
    putObj(m, x, 7, 14, true);
  }
  for (let y = 1; y < 7; y++) {
    putObj(m, 0, y, 14, true);
    putObj(m, 11, y, 14, true);
  }
  putObj(m, 1, 4, 39, false);
  putObj(m, 4, 0, 40, true);
  putObj(m, 8, 0, 40, true);
  putObj(m, 3, 2, 19, true);
  putObj(m, 4, 2, 38, true);
  putObj(m, 8, 5, 38, true);
  putObj(m, 9, 5, 19, true);
  putObj(m, 10, 4, 15, false);
  m.lights = [{ x: 5, y: 3, range: 5, angle: 360, facing: 0, on: true }];
  m.spawns = [{ x: 4, y: 4, group: "密道出口" }];
  m.weather = "fog";
  return m;
}

/** Builds the 4 connected Victorian mansion scenes ready for `POST /tables/{id}/tactical` publish. */
export function buildVictorianStudyScenes() {
  const bloodPng = makeBloodPoolPng();
  return [
    buildCorridorScene(bloodPng),
    buildStudyScene("scene-study", "维多利亚书房 · 案发现场", bloodPng, false),
    buildStudyScene("scene-study-aftermath", "维多利亚书房 · 案发之后", bloodPng, true),
    buildEscapeScene(bloodPng),
  ];
}

/** Builds the global variable definitions for the official event-chain example. */
export function buildVictorianStudyVariables() {
  return {
    utcOffsetMinutes: 480,
    variables: [
      {
        id: "case_happened",
        name: "案件已发生",
        scope: "global",
        type: "boolean",
        initialValue: false,
      },
      {
        id: "event_played",
        name: "事件已播放",
        scope: "global",
        type: "boolean",
        initialValue: false,
      },
    ],
  };
}

/** Builds the two official cutscene events (round > 20 flag + enter_scene dual-branch cutscene). */
export function buildVictorianStudyEvents({ playerTokenId, suspectTokenId, victimTokenId }) {
  return [
    {
      id: "evt-case-timeout",
      title: "回合超限 · 案件已发生",
      audience: { kind: "host" },
      triggers: [{ id: "tr-round-21", type: "round", round: 21 }],
      steps: [
        {
          id: "var-timeout-true",
          kind: "variable",
          variable: "case_happened",
          operation: { type: "set", value: true },
        },
      ],
    },
    {
      id: "evt-enter-study",
      title: "推门进入维多利亚书房 · 案发演出",
      lockMovement: true,
      audience: { kind: "table" },
      triggers: [{ id: "tr-enter-study", type: "enter_scene", scene: "scene-study" }],
      steps: [
        {
          id: "cond-sync-round",
          kind: "condition",
          branches: [
            {
              id: "br-round-gt-20",
              condition: { op: "compare", variable: "round", comparator: "gt", value: 20 },
              steps: [
                {
                  id: "var-set-happened-sync",
                  kind: "variable",
                  variable: "case_happened",
                  operation: { type: "set", value: true },
                },
              ],
            },
          ],
        },
        {
          id: "cond-event-guard",
          kind: "condition",
          branches: [
            {
              id: "br-not-played",
              condition: {
                op: "compare",
                variable: "event_played",
                comparator: "eq",
                value: false,
              },
              steps: [
                {
                  id: "cond-case-state",
                  kind: "condition",
                  branches: [
                    {
                      id: "br-live-murder",
                      condition: {
                        op: "compare",
                        variable: "case_happened",
                        comparator: "eq",
                        value: false,
                      },
                      steps: [
                        { id: "w-enter-settle", kind: "wait", durationMs: 320 },
                        {
                          id: "act-suspect-approach",
                          kind: "tactical_action",
                          action: {
                            op: "move",
                            id: suspectTokenId,
                            scene: "scene-study",
                            x: 8,
                            y: 6,
                            speed: 1,
                          },
                        },
                        {
                          id: "act-screen-flash",
                          kind: "tactical_action",
                          action: {
                            op: "weather",
                            scene: "scene-study",
                            weather: "clear",
                            effect: "flash",
                            durationMs: 200,
                          },
                        },
                        { id: "w-after-flash", kind: "wait", durationMs: 220 },
                        {
                          id: "act-victim-down",
                          kind: "tactical_action",
                          action: { op: "manage", id: victimTokenId, override: true },
                        },
                        {
                          id: "act-blood-1",
                          kind: "tactical_action",
                          action: {
                            op: "cell",
                            scene: "scene-study",
                            x: 9,
                            y: 7,
                            kind: "prop",
                            tile: BLOOD_TILE,
                          },
                        },
                        {
                          id: "act-blood-2",
                          kind: "tactical_action",
                          action: {
                            op: "cell",
                            scene: "scene-study",
                            x: 10,
                            y: 6,
                            kind: "prop",
                            tile: BLOOD_TILE,
                          },
                        },
                        { id: "w-victim-beat", kind: "wait", durationMs: 550 },
                        {
                          id: "act-suspect-flee-2x",
                          kind: "tactical_action",
                          action: {
                            op: "move",
                            id: suspectTokenId,
                            scene: "scene-study",
                            x: 15,
                            y: 6,
                            speed: 2,
                          },
                        },
                        {
                          id: "act-suspect-portal",
                          kind: "tactical_action",
                          action: { op: "portal", id: suspectTokenId },
                        },
                        {
                          id: "var-mark-happened",
                          kind: "variable",
                          variable: "case_happened",
                          operation: { type: "set", value: true },
                        },
                        {
                          id: "var-mark-played-a",
                          kind: "variable",
                          variable: "event_played",
                          operation: { type: "set", value: true },
                        },
                      ],
                    },
                  ],
                  else: {
                    id: "br-aftermath-shock",
                    steps: [
                      {
                        id: "act-tp-aftermath",
                        kind: "tactical_action",
                        action: {
                          op: "transfer",
                          scene: "scene-study-aftermath",
                          group: "书房入口",
                          ids: [playerTokenId],
                        },
                      },
                      {
                        id: "act-face-victim",
                        kind: "tactical_action",
                        action: { op: "face", id: playerTokenId, facing: 3 },
                      },
                      { id: "w-aftermath-load", kind: "wait", durationMs: 380 },
                      {
                        id: "act-player-shock-hop",
                        kind: "tactical_action",
                        action: {
                          op: "emotion",
                          id: playerTokenId,
                          icon: "!",
                          jump: true,
                        },
                      },
                      { id: "w-shock-land", kind: "wait", durationMs: 500 },
                      {
                        id: "act-player-rush-body",
                        kind: "tactical_action",
                        action: {
                          op: "move",
                          id: playerTokenId,
                          scene: "scene-study-aftermath",
                          x: 8,
                          y: 6,
                          speed: 2,
                        },
                      },
                      {
                        id: "act-player-face-body",
                        kind: "tactical_action",
                        action: { op: "face", id: playerTokenId, facing: 2 },
                      },
                      { id: "w-inspect-beat", kind: "wait", durationMs: 650 },
                      {
                        id: "act-clear-shock-icon",
                        kind: "tactical_action",
                        action: { op: "emotion", id: playerTokenId, icon: "" },
                      },
                      {
                        id: "var-mark-played-b",
                        kind: "variable",
                        variable: "event_played",
                        operation: { type: "set", value: true },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ];
}

async function apiRequest(baseUrl, method, path, body, token) {
  const res = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${JSON.stringify(json)}`);
  return json.data;
}

async function provisionTable({ baseUrl, gmToken, playerToken, playerUserId, title, startRound }) {
  const playerTokenId = `player:${playerUserId}`;
  const table = await apiRequest(
    baseUrl,
    "POST",
    "/tables",
    { module: "dice-chat", title },
    gmToken,
  );
  await apiRequest(baseUrl, "POST", `/tables/${table.id}/join`, {}, playerToken);

  let tac = await apiRequest(baseUrl, "GET", `/tables/${table.id}/tactical`, undefined, gmToken);
  const act = async (action) => {
    tac = await apiRequest(
      baseUrl,
      "POST",
      `/tables/${table.id}/tactical`,
      { version: tac.version, action },
      gmToken,
    );
    return tac;
  };

  await act({
    op: "settings",
    settings: {
      enabled: true,
      turn: "shared",
      free: false,
      fog: false,
      share: "team",
      shape: "circle",
      angle: 360,
      vision: 12,
      move: 24,
      downVision: "none",
      downMove: false,
      remember: true,
      sceneChat: false,
    },
  });

  await act({ op: "publish", scenes: buildVictorianStudyScenes() });
  await act({ op: "design", id: playerTokenId, sprite: AGENCYOS_64PX_SPRITES.investigator });
  await act({ op: "deploy", id: playerTokenId, scene: "scene-corridor", x: 7, y: 5 });
  await act({ op: "face", id: playerTokenId, facing: 3 });
  await act({
    op: "mark",
    scene: "scene-corridor",
    x: 7,
    y: 1,
    kind: "pin",
    text: "走上此格点「穿过门」推门进书房",
  });

  const studyScene = tac.scenes.find((s) => s.id === "scene-study");
  const suspect = studyScene?.pawns.find((p) => p.name.includes("嫌疑人"));
  const victim = studyScene?.pawns.find((p) => p.name.includes("受害者"));
  if (!suspect || !victim) throw new Error("Expected study NPC pawns after publish");

  await act({ op: "face", id: suspect.id, facing: 2 });
  await act({ op: "face", id: victim.id, facing: 1 });

  const vars = await apiRequest(
    baseUrl,
    "PUT",
    `/tables/${table.id}/tactical-variables`,
    { revision: 0, ...buildVictorianStudyVariables() },
    gmToken,
  );
  await apiRequest(
    baseUrl,
    "PUT",
    `/tables/${table.id}/tactical-events`,
    {
      revision: vars.revision,
      events: buildVictorianStudyEvents({
        playerTokenId,
        suspectTokenId: suspect.id,
        victimTokenId: victim.id,
      }),
    },
    gmToken,
  );

  await apiRequest(baseUrl, "POST", `/tables/${table.id}/start`, {}, gmToken);
  for (let r = 0; r < startRound; r++) await act({ op: "round" });
  const finalVars = await apiRequest(
    baseUrl,
    "GET",
    `/tables/${table.id}/tactical-variables`,
    undefined,
    gmToken,
  );
  return {
    tableId: table.id,
    round: tac.round,
    caseHappened: finalVars.globalValues.case_happened,
  };
}

async function main() {
  const baseUrl = (process.env.AGENCY_URL ?? "http://127.0.0.1:3001").replace(/\/+$/, "");
  const gmEmail = process.env.AGENCY_GM_EMAIL;
  const gmPassword = process.env.AGENCY_GM_PASSWORD;
  const playerEmail = process.env.AGENCY_PLAYER_EMAIL;
  const playerPassword = process.env.AGENCY_PLAYER_PASSWORD;
  if (!gmEmail || !gmPassword || !playerEmail || !playerPassword) {
    console.error(
      "Set AGENCY_GM_EMAIL, AGENCY_GM_PASSWORD, AGENCY_PLAYER_EMAIL, and AGENCY_PLAYER_PASSWORD before running.",
    );
    process.exitCode = 1;
    return;
  }
  const gm = await apiRequest(baseUrl, "POST", "/auth/login", {
    email: gmEmail,
    password: gmPassword,
  });
  const player = await apiRequest(baseUrl, "POST", "/auth/login", {
    email: playerEmail,
    password: playerPassword,
  });
  const liveWitness = await provisionTable({
    baseUrl,
    gmToken: gm.token,
    playerToken: player.token,
    playerUserId: player.user.id,
    title: "维多利亚书房案发演示（64px）· 第19回合（推门目击凶案）",
    startRound: 19,
  });
  const aftermath = await provisionTable({
    baseUrl,
    gmToken: gm.token,
    playerToken: player.token,
    playerUserId: player.user.id,
    title: "维多利亚书房案发演示（64px）· 第21回合（推门撞见事后现场）",
    startRound: 21,
  });
  console.log(JSON.stringify({ liveWitness, aftermath }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}

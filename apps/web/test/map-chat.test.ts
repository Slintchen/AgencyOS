import assert from "node:assert/strict";
import test from "node:test";
import { aimed } from "../src/platform/scene-chat/channels";
import {
  createFeed,
  followMap,
  mergeLines,
  newsIn,
  noAim,
  replyLine,
  spots,
  tableLine,
  type Aim,
  type Line,
} from "../src/platform/tactical-map/chat";
import { keepSize, pulled, readSize, usualSize } from "../src/platform/tactical-map/chatSize";
import { mapLine } from "../src/coc7/mapLine";
import type { Message } from "../src/coc7/types";
import type { DiceRoll, TableChannels, TableMessage } from "../src/platform/types";

const hall = { id: "hall", name: "大厅" };
const cellar = { id: "cellar", name: "地下室" };
type Scene = typeof hall;
const channels = (scenes: Scene[], players: string[] | null, factions: string[] = []) =>
  ({
    sceneChat: true,
    scenes: scenes.map((s) => ({ ...s, players })),
    factionChat: factions.length > 0,
    factions: factions.map((name) => ({ name, players })),
  }) satisfies TableChannels;
const asPlayer = (scenes: Scene[], ...factions: string[]) => channels(scenes, null, factions);
const asHost = (scenes: Scene[], ...factions: string[]) => channels(scenes, [], factions);
const labels = (aim: Aim) => spots(aim).map((s) => (s.name ? `${s.label} ${s.name}` : s.label));
const goesTo = (aim: Aim) => aimed(aim.target, aim.offered);

test("沙盘聊天框：全局、地点、阵营按顺序出现，没有的频道不显示", () => {
  const off = { sceneChat: false, scenes: [], factionChat: false, factions: [] };
  assert.deepEqual(labels(followMap(noAim, off, "hall", false)), ["全局"]);
  const alone = followMap(noAim, asPlayer([hall]), "hall", false);
  assert.deepEqual(labels(alone), ["全局", "地点 大厅"]);
  const split = followMap(alone, asPlayer([hall], "红队"), "hall", false);
  assert.deepEqual(labels(split), ["全局", "地点 大厅", "阵营 红队"]);
  // A host gets every faction, but only the scene on the map.
  const host = followMap(noAim, asHost([hall, cellar], "红队", "蓝队"), "cellar", false);
  assert.deepEqual(labels(host), ["全局", "地点 地下室", "阵营 红队", "阵营 蓝队"]);
  // One faction without another that has players.
  const lone = { ...asHost([hall], "红队"), factionChat: false };
  assert.deepEqual(labels(followMap(noAim, lone, "hall", false)), ["全局", "地点 大厅"]);
});

test("沙盘聊天框：默认发到地图上的场景，主持人换图后地点跟着换", () => {
  const table = asHost([hall, cellar]);
  const first = followMap(noAim, table, "hall", false);
  assert.equal(goesTo(first), "#hall");
  assert.equal(goesTo(followMap(first, table, "cellar", false)), "#cellar");
  // 全局 stays chosen wherever the map goes.
  const toAll = { ...first, target: "table" } as const;
  assert.equal(goesTo(followMap(toAll, table, "cellar", false)), "table");
});

test("沙盘聊天框：正在写的话不会因为地图切换而发到别的场景", () => {
  const table = asHost([hall, cellar]);
  const begun = followMap(noAim, table, "hall", false);
  const jumped = followMap(begun, table, "cellar", true);
  assert.equal(goesTo(jumped), "#hall");
  assert.deepEqual(labels(jumped), ["全局", "地点 大厅"]);
  assert.equal(goesTo(followMap(jumped, table, "cellar", false)), "#cellar");
  // A player's own words follow them out of a scene they may no longer speak in.
  const inHall = followMap(noAim, asPlayer([hall]), "hall", false);
  assert.equal(goesTo(followMap(inHall, asPlayer([cellar]), "cellar", true)), "#cellar");
});

test("沙盘聊天框：频道关闭后不会自动改发别处", () => {
  const split = followMap(noAim, asPlayer([hall], "红队"), "hall", false);
  const toFaction = { ...split, target: "@红队" } as const;
  assert.equal(goesTo(toFaction), "@红队");
  assert.equal(goesTo(followMap(toFaction, asPlayer([hall]), "hall", false)), null);
  // Off the map: the scene's words wait for a choice.
  const gone = followMap(split, asPlayer([]), "hall", false);
  assert.equal(goesTo(gone), null);
  assert.deepEqual(labels(gone), ["全局"]);
  // A scene without a channel for this player (one they only explored) leaves 地点 as it was.
  assert.equal(goesTo(followMap(split, asPlayer([hall], "红队"), "cellar", false)), "#hall");
});

const line = (id: string, at: string, extra: Partial<Line> = {}): Line => ({
  id,
  at: `2026-12-15T00:00:${at}.000Z`,
  who: "A",
  text: id,
  kind: "text",
  ...extra,
});

test("沙盘聊天框：按时间合并，新消息与历史分得清", () => {
  const here = [line("b", "02"), line("c", "03")];
  const merged = mergeLines(here, [
    line("d", "03"),
    line("a", "01"),
    line("b", "02", { text: "!" }),
  ]);
  assert.deepEqual(
    merged.map((l) => l.text),
    ["a", "!", "c", "d"],
  );
  const since = here[1].at;
  const ids = (found: Line[], from: string | undefined, pushed: boolean) =>
    newsIn(found, here, from, pushed).map((l) => l.id);
  // The first page is history, and so is an older one; only what came later is news.
  assert.deepEqual(ids([line("a", "01"), line("d", "04")], undefined, false), []);
  assert.deepEqual(ids([line("a", "01"), line("c", "03"), line("d", "04")], since, false), ["d"]);
  // What was pushed is news, also when two were said at once, but not a second time.
  assert.deepEqual(ids([line("d", "03")], since, true), ["d"]);
  assert.deepEqual(ids([line("c", "03")], since, true), []);
  // An answer for the sender stands behind everything said until then.
  const answered = mergeLines([replyLine(since, "帮助"), line("d", "04")], here);
  assert.deepEqual(
    answered.map((l) => l.text),
    ["b", "c", "帮助", "d"],
  );
});

test("沙盘聊天框：只通知仍在听的地图", () => {
  const feed = createFeed();
  const heard: (string | undefined)[] = [];
  const stop = feed.listen((l) => heard.push(l?.id));
  feed.tell(line("a", "01"));
  feed.tell();
  stop();
  feed.tell(line("b", "02"));
  assert.deepEqual(heard, ["a", undefined]);
});

test("沙盘聊天框：通用团的消息、掷骰与系统消息各成一行", () => {
  const one = [{ id: "gm", displayName: "阿明" }],
    two = [...one, { id: "gm2", displayName: "阿红" }];
  const message = (m: Partial<TableMessage>) =>
    ({
      id: "m",
      tableId: "t",
      kind: "text",
      authorId: "gm",
      authorName: "阿明",
      text: "你们看到了这个房间",
      roll: null,
      createdAt: "2026-12-15T00:00:00.000Z",
      scene: hall,
      faction: null,
      ...m,
    }) as TableMessage;
  const said = (m: Partial<TableMessage>, hosts = one) => {
    const l = tableLine(message(m), hosts, "p1");
    return `${l.who}|${l.text}`;
  };
  assert.equal(said({}), "主持人|你们看到了这个房间");
  assert.equal(said({}, two), "主持人 阿明|你们看到了这个房间");
  assert.equal(said({ authorId: "p1", authorName: "A", text: "我要侦察" }), "A|我要侦察");
  assert.equal(
    said({ kind: "system", authorId: null, authorName: null, text: "开始了" }),
    "null|开始了",
  );
  const roll = {
    expression: "1d20+3",
    total: 12,
    purpose: "侦察",
    visibility: "table",
    adjustments: [],
  } as unknown as DiceRoll;
  const rolled = (r: object) =>
    said({ kind: "roll", authorId: "p1", authorName: "A", text: null, roll: { ...roll, ...r } });
  assert.equal(rolled({}), "A|1d20+3 = 12 · 侦察");
  assert.equal(rolled({ purpose: "", visibility: "hosts" }), "A|1d20+3 = 12（仅主持人可见）");
  // The troupe's dice commands repeat who rolls and the dice.
  assert.equal(rolled({ purpose: "A · 侦察（1d20+3）" }), "A|1d20+3 = 12 · 侦察");
  assert.equal(
    rolled({ purpose: "A 进行「侦察」判定（D100 目标 60）" }),
    "A|1d20+3 = 12 · 进行「侦察」判定（D100 目标 60）",
  );
  assert.equal(rolled({ purpose: "AB 的侦察" }), "A|1d20+3 = 12 · AB 的侦察");
  // The result stands after its last adjustment, as on the card in the room.
  assert.equal(
    rolled({ adjustments: [{ result: { from: 12, to: 17 } }, { result: null }] }),
    "A|1d20+3 = 17 · 侦察",
  );
  const mine = tableLine(message({ authorId: "p1" }), one, "p1");
  assert.ok(mine.mine && mine.scene === hall);
});

test("调查沙盘聊天框：检定、伤害、图片与暗骰各成一行", () => {
  const said = (m: object) => {
    const l = mapLine(
      {
        id: "m",
        author: "林远",
        userId: "p1",
        kind: "text",
        content: "我要侦查",
        createdAt: "2026-12-15T00:00:00.000Z",
        ...m,
      } as Message,
      "p1",
    );
    return `${l.who}|${l.text}`;
  };
  const check = {
    kind: "skill",
    value: 45,
    target: 60,
    label: "侦查",
    level: "regular",
    success: true,
    difficulty: "regular",
    characterName: "林远",
    purpose: "寻找暗门",
  };
  const roll = (r: object, m: object = {}) =>
    said({ kind: "roll", roll: { ...check, ...r }, ...m });
  assert.equal(said({}), "林远|我要侦查");
  assert.equal(roll({}), "林远|侦查 45 / 60 成功 · 寻找暗门");
  assert.equal(
    roll({ difficulty: "hard", success: false, target: 30 }),
    "林远|侦查（困难） 45 / 30 成功，未达到要求 · 寻找暗门",
  );
  assert.equal(
    roll({ kind: "damage", expression: "1D6+1", total: 5, label: "匕首", purpose: "" }),
    "林远|匕首 伤害 1D6+1 = 5",
  );
  assert.equal(
    roll({}, { author: "守密人", visibility: "keeper" }),
    "守密人|林远 侦查 45 / 60 成功 · 寻找暗门（暗骰，仅守密人）",
  );
  assert.equal(
    said({ kind: "roll", roll: { kind: "custom", expression: "2D6", total: 7 } }),
    "林远|2D6 = 7",
  );
  assert.equal(said({ kind: "image", content: "图片", imageUrl: "/x" }), "林远|〔图片〕");
  assert.equal(said({ kind: "image", content: "消息已撤回" }), "林远|消息已撤回");
  assert.equal(said({ kind: "system", author: "战斗记录", content: "第 1 轮" }), "null|第 1 轮");
});

test("沙盘聊天框：最多拉到默认宽度的两倍、默认高度的三倍", () => {
  const { width, height } = usualSize;
  const far = { width: 5000, height: 5000 };
  assert.deepEqual(pulled(usualSize, "corner", far), { width: 2 * width, height: 3 * height });
  assert.deepEqual(pulled(usualSize, "corner", { width: 601.4, height: 300.6 }), {
    width: 601,
    height: 301,
  });
  // Small enough to see the map, and large enough to read and write.
  const least = pulled(usualSize, "corner", { width: -50, height: 0 });
  assert.ok(least.width >= 240 && least.width < width);
  assert.ok(least.height >= 120 && least.height < height);
  // An edge only changes its own side.
  assert.deepEqual(pulled(usualSize, "left", far), { width: 2 * width, height });
  assert.deepEqual(pulled(usualSize, "top", far), { width, height: 3 * height });
});

test("沙盘聊天框：大小记在浏览器里，读不到时用默认大小", (t) => {
  const was = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (was) Object.defineProperty(globalThis, "localStorage", was);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  let kept: string | null = null;
  const stand = (value: unknown) =>
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value });
  stand({ getItem: () => kept, setItem: (_: string, value: string) => (kept = value) });
  assert.deepEqual(readSize(), usualSize);
  keepSize({ width: 512, height: 480 });
  assert.deepEqual(readSize(), { width: 512, height: 480 });
  // What another version or another page left there.
  for (const odd of ["", "null", "[]", "{", '{"width":500}', '{"width":"9","height":null}']) {
    kept = odd;
    assert.deepEqual(readSize(), usualSize, odd);
  }
  kept = '{"width":99999,"height":1}';
  assert.deepEqual(readSize(), pulled(usualSize, "corner", { width: 99999, height: 1 }));
  // Private browsing: it works, and forgets.
  const blocked = () => {
    throw new Error("blocked");
  };
  stand({ getItem: blocked, setItem: blocked });
  assert.deepEqual(readSize(), usualSize);
  keepSize({ width: 512, height: 480 });
});

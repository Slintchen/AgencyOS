import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Battle, Setup } from "../src/platform/encounter/Battle";
import { Music, openTrack } from "../src/platform/encounter/Music";
import {
  mergeRoster,
  participants,
  position,
  type Snapshot,
} from "../src/platform/encounter/model";

const hero = { id: "a", name: "旅人", npc: false };
const foe = { id: "b", name: "石像", npc: true };
const roster = [hero, foe];
const snapshot: Snapshot = {
  version: 3,
  mode: "manual",
  round: 1,
  current: hero.id,
  reason: "",
  log: [],
  roster,
  fighters: roster.map((seat, i) => ({
    ...seat,
    initiative: 20 - i,
    hp: 12,
    x: i,
    y: 0,
    faction: seat.name,
    surprised: !i,
    dead: false,
    disabled: false,
  })),
};
const controls = { busy: false, send: async () => true, snapshot };

test("默认全选；轮询保留平局顺序、手动阵营、突袭、未完成坐标，移除离席者", () => {
  const rows = mergeRoster(roster, []);
  assert.ok(rows.every((r) => r.selected));
  const next = mergeRoster(
    [{ ...hero, name: "游侠" }, foe, { ...foe, id: "c" }],
    [
      { ...rows[1], faction: " 城卫 ", surprised: true },
      { ...rows[0], x: "" },
      { ...rows[1], id: "gone" },
    ],
  );
  assert.deepEqual(
    next.map((r) => r.id),
    ["b", "a", "c"],
  );
  assert.equal(next[1].name, "游侠");
  assert.equal(next[1].x, "");
  assert.notEqual(next[2].y, next[0].y);
  next[1].x = "2";
  next[2].selected = false;
  assert.deepEqual(participants(next), [
    { id: "b", x: 6, y: 0, faction: "城卫", surprised: true },
    { id: "a", x: 2, y: 0, faction: "冒险者", surprised: false },
  ]);
});

test("开战检查人数、玩家与阵营；开战和移位都拒绝空白、小数、越界与重叠", () => {
  const [a, b] = mergeRoster(roster, []);
  assert.match(String(participants([b])), /玩家/);
  assert.match(String(participants([a, b, ...Array(39).fill(b)])), /40/);
  assert.match(String(participants([a, { ...b, faction: ` ${a.faction} ` }])), /两个阵营/);
  for (const faction of ["  ", "甲".repeat(17)])
    assert.match(String(participants([a, { ...b, faction }])), /1–16/);
  for (const x of ["", " ", "0.1", "-1", "256", "1e1"])
    assert.match(String(participants([a, { ...b, x }])), /整数/);
  assert.match(String(position({ x: "00", y: "0" }, snapshot.fighters)), /占用/);
  assert.deepEqual(position({ x: "255", y: "0" }, snapshot.fighters), { x: 255, y: 0 });
});

test("双版突袭规则分开显示；玩家仅看已公开的先攻和自身 HP，不能切换模式、推进、移位或退战", () => {
  const setup = (edition: string) =>
    renderToStaticMarkup(createElement(Setup, { ...controls, edition }));
  assert.match(setup("2024"), /先攻时具有劣势/);
  assert.match(setup("2014"), /首次回合结束前不能反应/);
  const battle = (host: boolean, edition: string) => {
    const view = host
      ? snapshot
      : {
          ...snapshot,
          roster: [],
          fighters: snapshot.fighters.map((f) => (f.npc ? { ...f, hp: undefined } : f)),
        };
    return renderToStaticMarkup(
      createElement(Battle, { ...controls, host, edition, snapshot: view }),
    );
  };
  const player = battle(false, "2024");
  assert.match(player, /先攻 20 · 旅人/);
  assert.match(player, /HP 12/);
  assert.equal(player.match(/HP/g)?.length, 1);
  assert.doesNotMatch(player, /button|select|调整位置|本回合受突袭/);
  const dm = battle(true, "2014");
  for (const action of ["本回合受突袭", "下一回合", "调整位置", "离开战斗轮", "NPC 自律"])
    assert.ok(dm.includes(action));
});

test("配乐须本机选择并授权，初始无音源；切曲和卸载暂停、释放 URL，忽略上一首迟到的拒播", async (t) => {
  const html = renderToStaticMarkup(createElement(Music, { battle: false }));
  assert.match(html, /确认有播放权并启用/);
  assert.doesNotMatch(html, /src=|autoplay/i);
  assert.equal(html.match(/type="file"/g)?.length, 2);
  const events: string[] = [];
  t.mock.method(URL, "createObjectURL", (f: File) => `blob:${f.name}`);
  t.mock.method(URL, "revokeObjectURL", (url: string) => events.push(url));
  let failures = 0;
  const audio = {
    currentTime: 0,
    play: async () => {
      throw new Error("blocked");
    },
    pause: () => events.push("pause"),
    removeAttribute: (key: string) => events.push(key),
    load: () => events.push("load"),
  } as unknown as HTMLAudioElement;
  const start = (name: string) => openTrack(audio, new File([], name), () => failures++, 12);
  const stop = start("one");
  assert.equal(stop(), 12);
  const end = start("two");
  await Promise.resolve();
  assert.equal(failures, 1);
  end();
  assert.deepEqual(events, [
    "pause",
    "src",
    "load",
    "blob:one",
    "pause",
    "src",
    "load",
    "blob:two",
  ]);
});

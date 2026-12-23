import assert from "node:assert/strict";
import test from "node:test";
import { transferDestination } from "../src/platform/tactical-map/install/follow.ts";
import {
  chapterMaps,
  installRequest,
  playerCards,
  requiresTurns,
  reviewVersions,
} from "../src/platform/tactical-map/install/plan.ts";
import { emptyScene, type Pawn } from "../src/platform/tactical-map/model.ts";
import { jailSetup } from "../src/platform/tactical-map/setup/index.ts";

const players = [
  { id: "a", displayName: "玩家甲" },
  { id: "b", displayName: "玩家乙" },
];
const cards = playerCards(players, [
  { id: "npc", name: "看守" },
  { id: "departed", name: "离席角色", owner: "c" },
  { id: "one", name: "同名角色", owner: "a" },
  { id: "two", name: "同名角色", owner: "b" },
]);
const choices = new Map([
  ["ally", "one"],
  ["hero", "two"],
]);
const bindings = [
  { slotId: "hero", cardId: "two" },
  { slotId: "ally", cardId: "one" },
];

test("review requires both versions and a host projection with no previous runs", () => {
  const map = { version: 2, cards: [], scenes: [] };
  const events = { revision: 5, definitions: [{ secretNotes: "private" }], runs: [] };
  assert.deepEqual(reviewVersions(map, events), { version: 2, revision: 5, count: 1 });
  assert.throws(() => reviewVersions(map, { revision: 0, runs: [] }), /主持/);
  assert.throws(() => reviewVersions(map, { ...events, revision: -1 }), /主持/);
  assert.throws(
    () => reviewVersions(map, { ...events, runs: [{ status: "completed" }] }),
    /已有事件/,
  );
  assert.throws(() => reviewVersions({ ...map, version: NaN }, events), /地图/);
});

test("role slots must be explicitly assigned to distinct, still-seated player cards", () => {
  assert.deepEqual(
    cards.map((c) => c.label),
    ["同名角色 · 玩家甲", "同名角色 · 玩家乙"],
  );
  const file = { name: "本机文件.json", setup: jailSetup() };
  assert.equal(installRequest(file, 7, 2, cards, new Map()), undefined);
  for (const id of ["", "departed", "npc", "one"]) {
    assert.equal(installRequest(file, 7, 2, cards, new Map(choices).set("hero", id)), undefined);
  }
  assert.equal(installRequest(file, 7, 2, cards.slice(1), choices), undefined);
  assert.deepEqual(installRequest(file, 7, 2, cards, choices), {
    version: 7,
    revision: 2,
    setup: file.setup,
    bindings,
  });
});

test("only current chapter map snapshots are offered, preserving private binding order", () => {
  const chapter = { id: "first", title: "序章" };
  const setup = jailSetup();
  const release = {
    chapters: [
      { id: "first", resources: ["two", "note", "text-only", "one"] },
      { id: "later", resources: ["secret"] },
    ],
    library: [
      { id: "one", name: "山门", kind: "地图", setup },
      { id: "text-only", name: "草稿", kind: "地图" },
      { id: "note", name: "证物", kind: "线索" },
      { id: "two", name: "牢房", kind: "地图", setup },
      { id: "secret", name: "终章", kind: "地图", setup },
    ],
  };
  assert.throws(() => chapterMaps({ chapter }), /主持/);
  assert.throws(() => chapterMaps({ chapter, release: { ...release, library: [] } }), /主持/);
  assert.throws(
    () =>
      chapterMaps({
        chapter,
        release: { ...release, library: [...release.library, release.library[0]] },
      }),
    /主持/,
  );
  assert.deepEqual(chapterMaps({ chapter, release: { chapters: [chapter] } }).maps, []);
  const { maps } = chapterMaps({ chapter, release });
  assert.deepEqual(
    maps.map((m) => m.id),
    ["two", "one"],
  );
  const candidate = { name: maps[0].name, setup, resourceId: maps[0].id };
  assert.deepEqual(installRequest(candidate, 9, 0, cards, choices), {
    version: 9,
    revision: 0,
    resourceId: "two",
    bindings,
  });
});

test("the exhaust prerequisite applies to steps inside branches as well as the prison demo", () => {
  const setup = jailSetup();
  assert.equal(requiresTurns(setup), true);
  const wake = setup.events.pop()!;
  assert.equal(requiresTurns(setup), false);
  setup.events[0].steps.push({
    kind: "condition",
    id: "if",
    branches: [],
    else: { id: "otherwise", steps: wake.steps },
  });
  assert.equal(requiresTurns(setup), true);
});

test("follow only a party member seen at both ends, not an NPC or another player's piece", () => {
  const piece: Pawn = {
    id: "hero",
    name: "调查员",
    x: 1,
    y: 1,
    locked: true,
    player: false,
    hidden: false,
    portrait: 1,
  };
  const hall = { ...emptyScene("廊", 3, 3), id: "hall", pawns: [piece] };
  const jail = { ...emptyScene("牢", 3, 3), id: "jail", pawns: [piece] };
  assert.equal(transferDestination(hall, [jail], false), undefined);
  piece.controls = true;
  assert.equal(transferDestination(hall, [], false), undefined);
  assert.equal(transferDestination(hall, [hall], false), undefined);
  assert.equal(transferDestination(hall, [jail], false), "jail");
  assert.equal(transferDestination(hall, [jail], true), undefined);
  piece.owner = "a";
  assert.equal(transferDestination(hall, [jail], true), "jail");
});

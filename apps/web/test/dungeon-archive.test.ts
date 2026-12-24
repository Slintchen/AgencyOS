import assert from "node:assert/strict";
import test from "node:test";
import { archiveEditions, hasArchive } from "../src/platform/dungeon/archive/availability";
import { archiveChannel } from "../src/platform/dungeon/archive/bridge";
import type { RulesModule } from "../src/platform/types";

const module = {
  id: "dnd5e",
  state: "running",
  tables: { generic: true },
  capabilities: ["dnd5e.archive-v1"],
  sheets: {
    kinds: [
      { seat: "required", ruleSet: "2024" },
      { seat: "required", ruleSet: "2014" },
      { seat: "none", ruleSet: "2014" },
    ],
  },
} as RulesModule;
const serves = (key: string) => key === "dnd5e.sdk-web-v1";

test("archive requires an opted-in running module, its web installation and a supported edition", () => {
  assert.equal(hasArchive(module, serves), true);
  assert.deepEqual(archiveEditions(module), ["2024", "2014"]);
  assert.equal(hasArchive(undefined, serves), false);
  assert.equal(hasArchive({ ...module, state: "refused" }, serves), false);
  assert.equal(hasArchive({ ...module, sheets: null }, serves), false);
  assert.equal(hasArchive({ ...module, capabilities: ["other.archive-v1"] }, serves), false);
  assert.equal(
    hasArchive({ ...module, id: "other" }, () => true),
    false,
  );
  assert.equal(
    hasArchive(module, () => false),
    false,
  );
});

const origin = "https://local.example";
const source = {} as Window;
const request = crypto.randomUUID();
const monster = {
  name: "鹰",
  source: "XMM",
  cr: "1/4",
  hp: 3,
  ac: 12,
  speed: 0,
  str: 6,
  dex: 15,
  con: 10,
  int: 2,
  wis: 14,
  cha: 7,
};
function channel(picking = true, edition = "2024") {
  const receive = archiveChannel(origin, source, "dnd5e", edition, request, picking);
  const ready = { origin, source, data: { type: "dnd5e.archive.ready", edition, request } };
  const choose = {
    origin,
    source,
    data: { type: "dnd5e.archive.monster", edition, request, monster },
  };
  return { receive, ready, choose };
}

test("standalone archive never returns a selection; the picker requires a matching ready message", () => {
  const reader = channel(false);
  assert.deepEqual(reader.receive(reader.ready), { type: "ready" });
  assert.equal(reader.receive(reader.choose), undefined);
  const { receive, ready, choose } = channel();
  assert.equal(receive(choose), undefined);
  for (const event of [ready, choose]) {
    assert.equal(receive({ ...event, source: {} as Window }), undefined);
    assert.equal(receive({ ...event, origin: "https://other.example" }), undefined);
    assert.equal(receive({ ...event, data: { ...event.data, request: "previous" } }), undefined);
    assert.equal(
      receive({ ...event, data: { ...event.data, type: "other.archive.ready" } }),
      undefined,
    );
    assert.equal(receive({ ...event, data: { ...event.data, edition: "2014" } }), undefined);
    if (event === ready) assert.deepEqual(receive(ready), { type: "ready" });
  }
  assert.equal(receive(ready), undefined);
  assert.deepEqual(
    receive({
      ...choose,
      data: {
        ...choose.data,
        monster: { ...monster, raw: { html: "<i>text</i>" }, privateNote: "private" },
      },
    }),
    { type: "pick", monster },
  );
  assert.equal(receive(choose), undefined);
});

test("invalid monster data cannot enter the draft and does not block another selection", () => {
  const { receive, ready, choose } = channel();
  receive(ready);
  for (const bad of [
    { name: " " },
    { name: "a".repeat(65) },
    { name: "<b>鹰</b>" },
    { name: "a\nb" },
    { source: "MM" },
    { source: "x".repeat(33) },
    { cr: "1/3" },
    { cr: "0".repeat(13) },
    { hp: 10000 },
    { hp: 0 },
    { hp: "4" },
    { ac: 0 },
    { ac: 100 },
    { speed: 1000 },
    { speed: -1 },
    { str: 31 },
    { dex: 1.5 },
    { con: 0 },
    { int: NaN },
    { wis: undefined },
    { cha: 1e8 },
  ]) {
    assert.deepEqual(
      receive({ ...choose, data: { ...choose.data, monster: { ...monster, ...bad } } }),
      { type: "invalid" },
    );
  }
  assert.deepEqual(receive(choose), { type: "pick", monster });
});

test("2014 picker rejects 2024-only sources and accepts same-edition core data", () => {
  const { receive, ready, choose } = channel(true, "2014");
  receive(ready);
  assert.deepEqual(receive(choose), { type: "invalid" });
  const classic = { ...monster, source: "MM", cr: "" };
  assert.deepEqual(receive({ ...choose, data: { ...choose.data, monster: classic } }), {
    type: "pick",
    monster: classic,
  });
});

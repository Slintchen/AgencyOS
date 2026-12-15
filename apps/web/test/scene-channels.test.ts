import assert from "node:assert/strict";
import test from "node:test";
import {
  channelTabs,
  inView,
  mayShow,
  nextTarget,
  readableChanged,
  viewQuery,
} from "../src/platform/scene-chat/channels";
import { tableFeatures } from "../src/platform/tableFeatures";
import { rollAsTableMessage } from "../src/platform/helpers";
import type { DiceRoll, RulesModule, TableChannels } from "../src/platform/types";

const player = { secrets: false, ended: false };
const host = { secrets: true, ended: false };
const hall = { id: "hall", name: "大厅" };
const cellar = { id: "cellar", name: "地下室" };
const at = (...scenes: { id: string; name: string }[]): TableChannels => ({
  sceneChat: true,
  scenes: scenes.map((s) => ({ ...s, players: null })),
});
/** The same as a host gets it: with who is in each scene. */
const all = (...scenes: { id: string; name: string }[]): TableChannels => ({
  sceneChat: true,
  scenes: scenes.map((s) => ({ ...s, players: [] })),
});
const off: TableChannels = { sceneChat: false, scenes: [] };

test("频道视图：查询参数与本地筛选一致", () => {
  assert.deepEqual(viewQuery("all"), {});
  assert.deepEqual(viewQuery("table"), { channel: "table" });
  assert.deepEqual(viewQuery("hall"), { scene: "hall" });
  assert.ok(inView({ scene: hall }, "all") && inView({}, "all"));
  assert.ok(inView({}, "table") && !inView({ scene: hall }, "table"));
  assert.ok(inView({ scene: hall }, "hall") && !inView({ scene: cellar }, "hall"));
  assert.ok(!inView({}, "hall"));
});

test("推送：玩家只显示当前所在场景的消息，主持人和结束后的读者不受限", () => {
  assert.ok(mayShow({}, null, player));
  assert.ok(mayShow({ scene: hall }, at(hall), player));
  assert.ok(!mayShow({ scene: cellar }, at(hall), player));
  assert.ok(!mayShow({ scene: hall }, null, player));
  assert.ok(mayShow({ scene: cellar }, null, host));
  assert.ok(mayShow({ scene: cellar }, off, { ...player, ended: true }));
});

test("换场景后要丢弃旧记录重新读取；主持人与首次载入不用", () => {
  assert.ok(readableChanged(at(hall), at(cellar), player));
  assert.ok(readableChanged(at(hall), off, player));
  assert.ok(!readableChanged(at(hall, cellar), at(cellar, hall), player));
  assert.ok(!readableChanged(null, at(hall), player));
  assert.ok(!readableChanged(at(hall), at(hall, cellar), host));
});

test("发送目标跟随棋子，原来发往场景的话不会自动改发全桌", () => {
  // Entering the room: a player speaks where they stand, a host to the whole table.
  assert.equal(nextTarget("table", null, at(hall)), "hall");
  assert.equal(nextTarget("table", null, all(hall, cellar)), "table");
  assert.equal(nextTarget("table", null, off), "table");
  // Moving on.
  assert.equal(nextTarget("hall", at(hall), at(cellar)), "cellar");
  assert.equal(nextTarget("hall", at(hall), at(hall, cellar)), "hall");
  // Off the map, or the channels turned off: a choice is needed.
  assert.equal(nextTarget("hall", at(hall), at()), null);
  assert.equal(nextTarget("hall", at(hall), off), null);
  assert.equal(nextTarget(null, off, off), null);
  assert.equal(nextTarget("hall", all(hall, cellar), all(cellar)), null);
  // The whole table, chosen while in a scene, stays chosen; without a scene it was no choice.
  assert.equal(nextTarget("table", at(hall), at(cellar)), "table");
  assert.equal(nextTarget("table", at(), at(cellar)), "cellar");
});

test("频道标签：进行中的玩家只有当前场景，主持人和结束后还有出现过的场景", () => {
  assert.deepEqual(channelTabs(at(hall), [cellar], player), [hall]);
  assert.deepEqual(channelTabs(at(hall), [hall, cellar], host), [hall, cellar]);
  assert.deepEqual(channelTabs(off, [cellar], { ...player, ended: true }), [cellar]);
});

test("旧服务器没有场景频道；掷骰转成聊天消息时保留场景", () => {
  const module = {
    state: "running",
    capabilities: [],
    tables: { chat: true, features: { chat: true, tacticalMap: true } },
  } as unknown as RulesModule;
  assert.equal(tableFeatures(module).sceneChat, false);
  assert.equal(tableFeatures(undefined).sceneChat, false);
  const roll = { id: "r", actorId: "a", createdAt: "2026-12-15T00:00:00Z", scene: hall };
  assert.deepEqual(rollAsTableMessage("t", roll as DiceRoll).scene, hall);
});

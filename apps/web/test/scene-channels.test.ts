import assert from "node:assert/strict";
import test from "node:test";
import {
  aimed,
  channelOf,
  channelTabs,
  channelTo,
  inView,
  mayShow,
  nextTarget,
  noChannels,
  openChannels,
  readableChanged,
  viewQuery,
} from "../src/platform/scene-chat/channels";
import { tableFeatures } from "../src/platform/tableFeatures";
import { rollAsTableMessage } from "../src/platform/helpers";
import type { DiceRoll, RulesModule, TableChannels } from "../src/platform/types";

const player = { secrets: false, ended: false };
const host = { secrets: true, ended: false };
const ended = { secrets: false, ended: true };
const hall = { id: "hall", name: "大厅" };
const cellar = { id: "cellar", name: "地下室" };
/** The channels of a table as a player gets them: the scenes and the faction they are in. */
const at = (scenes: { id: string; name: string }[], faction?: string): TableChannels => ({
  sceneChat: true,
  scenes: scenes.map((s) => ({ ...s, players: null })),
  factionChat: !!faction,
  factions: faction ? [{ name: faction, players: null }] : [],
});
/** The same as a host gets them: with who is in each. */
const all = (scenes: { id: string; name: string }[], factions: string[] = []): TableChannels => ({
  sceneChat: true,
  scenes: scenes.map((s) => ({ ...s, players: [] })),
  factionChat: factions.length > 1,
  factions: factions.map((name) => ({ name, players: [] })),
});
const keys = (list: { key: string }[]) => list.map((c) => c.key);

test("频道视图：查询参数、请求字段与本地筛选一致", () => {
  assert.deepEqual(viewQuery("all"), {});
  assert.deepEqual(viewQuery("table"), { channel: "table" });
  assert.deepEqual(viewQuery("#hall"), { scene: "hall" });
  assert.deepEqual(viewQuery("@红队"), { faction: "红队" });
  assert.deepEqual(channelTo("table"), {});
  assert.ok(inView({ scene: hall }, "all") && inView({ faction: "红队" }, "all"));
  assert.ok(inView({}, "table") && !inView({ scene: hall }, "table"));
  assert.ok(!inView({ faction: "红队" }, "table"));
  assert.ok(inView({ scene: hall }, "#hall") && !inView({ scene: cellar }, "#hall"));
  assert.ok(!inView({ scene: null, faction: null }, "#hall"));
  // A faction may be named like a scene's id, and like the whole table's channel.
  assert.equal(channelOf({ faction: "hall" }), "@hall");
  assert.ok(!inView({ faction: "hall" }, "#hall") && !inView({ faction: "table" }, "table"));
});

test("推送：玩家只显示自己所在场景和阵营的消息，主持人和结束后的读者不受限", () => {
  assert.ok(mayShow({}, null, player));
  assert.ok(mayShow({ scene: hall }, at([hall]), player));
  assert.ok(!mayShow({ scene: cellar }, at([hall]), player));
  assert.ok(!mayShow({ scene: hall }, null, player));
  assert.ok(mayShow({ faction: "红队" }, at([hall], "红队"), player));
  assert.ok(!mayShow({ faction: "蓝队" }, at([hall], "红队"), player));
  assert.ok(mayShow({ scene: cellar }, null, host) && mayShow({ faction: "蓝队" }, null, host));
  assert.ok(mayShow({ scene: cellar }, noChannels, ended));
});

test("换场景或换阵营后要丢弃旧记录重新读取；主持人与首次载入不用", () => {
  assert.ok(readableChanged(at([hall]), at([cellar]), player));
  assert.ok(readableChanged(at([hall]), noChannels, player));
  assert.ok(readableChanged(at([hall], "红队"), at([hall], "蓝队"), player));
  assert.ok(!readableChanged(at([hall, cellar]), at([cellar, hall]), player));
  assert.ok(!readableChanged(null, at([hall]), player));
  assert.ok(!readableChanged(at([hall]), at([hall, cellar]), host));
});

test("发送目标跟随棋子；发往场景或阵营的话不会自动改发别处", () => {
  // Entering the room: a player speaks where they stand, a host to the whole table.
  assert.equal(nextTarget("table", null, at([hall], "红队")), "#hall");
  assert.equal(nextTarget("table", null, all([hall, cellar])), "table");
  assert.equal(nextTarget("table", null, noChannels), "table");
  // Moving on.
  assert.equal(nextTarget("#hall", at([hall]), at([cellar])), "#cellar");
  assert.equal(nextTarget("#hall", at([hall]), at([hall, cellar])), "#hall");
  // Off the map, or the channels turned off: still aimed there, and a choice is needed.
  for (const [prev, next] of [
    [at([hall]), at([])],
    [at([hall]), noChannels],
    [all([hall, cellar]), all([cellar])],
  ]) {
    const target = nextTarget("#hall", prev, next);
    assert.equal(target, "#hall");
    assert.equal(aimed(target, next), null);
  }
  // A faction's words never go to the scene, nor to the whole table, when its channel closes.
  const closed = nextTarget("@红队", at([hall], "红队"), at([hall]));
  assert.equal(aimed(closed, at([hall])), null);
  assert.equal(
    aimed(nextTarget(closed, at([hall]), at([hall], "红队")), at([hall], "红队")),
    "@红队",
  );
  // The whole table, chosen while in a scene, stays chosen; without a scene it was no choice.
  assert.equal(nextTarget("table", at([hall]), at([cellar])), "table");
  assert.equal(nextTarget("table", at([]), at([cellar])), "#cellar");
  assert.equal(aimed("table", null), "table");
  assert.equal(aimed("#hall", null), null);
});

test("阵营频道只在其他阵营也有玩家时出现", () => {
  // The server lists a lone faction to its host without opening a channel for it.
  const lone = { ...all([hall], ["红队"]), factionChat: false };
  assert.deepEqual(keys(openChannels(lone)), ["#hall"]);
  assert.deepEqual(keys(channelTabs(lone, [], host)), ["#hall"]);
  assert.equal(aimed("@红队", lone), null);
  const both = all([hall], ["红队", "蓝队"]);
  assert.deepEqual(keys(openChannels(both)), ["#hall", "@红队", "@蓝队"]);
  assert.deepEqual(keys(channelTabs(both, [], host)), ["#hall", "@红队", "@蓝队"]);
});

test("频道标签：进行中的玩家只有当前频道，主持人和结束后还有出现过的频道", () => {
  const seen = [
    { key: "@红队", name: "红队", players: null },
    { key: "#hall", name: "大厅", players: null },
    { key: "#cellar", name: "地下室", players: null },
  ] as const;
  assert.deepEqual(keys(channelTabs(at([hall], "红队"), seen, player)), ["#hall", "@红队"]);
  // The scene and the faction that are still there are not listed twice, and scenes come first.
  assert.deepEqual(keys(channelTabs(all([hall], ["红队", "蓝队"]), seen, host)), [
    "#hall",
    "#cellar",
    "@红队",
    "@蓝队",
  ]);
  // While one faction has all the players its tab goes, also for a host who saw its channel.
  assert.deepEqual(keys(channelTabs(all([hall], ["红队"]), seen, host)), ["#hall", "#cellar"]);
  assert.deepEqual(keys(channelTabs(noChannels, seen, ended)), ["#hall", "#cellar", "@红队"]);
});

test("旧服务器没有场景频道；掷骰转成聊天消息时保留频道", () => {
  const module = {
    state: "running",
    capabilities: [],
    tables: { chat: true, features: { chat: true, tacticalMap: true } },
  } as unknown as RulesModule;
  assert.equal(tableFeatures(module).sceneChat, false);
  assert.equal(tableFeatures(undefined).sceneChat, false);
  const roll = { id: "r", actorId: "a", createdAt: "2026-12-15T00:00:00Z" };
  const said = (channel: object) => rollAsTableMessage("t", { ...roll, ...channel } as DiceRoll);
  assert.deepEqual(said({ scene: hall, faction: null }).scene, hall);
  assert.equal(said({ scene: null, faction: "红队" }).faction, "红队");
});

import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Ledger } from "../src/platform/encounter/loot/Ledger";
import {
  available,
  capacity,
  item,
  previewCommand,
  propose,
  syncLoot,
  visibleLedger,
  writeCommand,
  type Command,
  type Preview,
  type Snapshot,
} from "../src/platform/encounter/loot/model";

const snapshot: Snapshot = {
  version: 4,
  me: "a",
  pool: [{ name: "金币", qty: 10 }],
  players: [
    { id: "a", name: "旅人", items: [{ name: "绳索", qty: 2 }] },
    { id: "b", name: "法师", items: [{ name: "药水", qty: 3 }] },
  ],
  offers: [
    { id: "1", from: "a", to: "b", give: { name: "绳索", qty: 1 }, want: { name: "药水", qty: 1 } },
  ],
};

test("物品名称拒绝控制字符、双向控制字符，数量必须是 1–9999 整数", () => {
  assert.deepEqual(item({ name: "  金币 ", qty: "2" }), { name: "金币", qty: 2 });
  for (const name of ["", "   ", "a\u202eb", "a\n", "a\ud800", "币".repeat(61)])
    assert.match(String(item({ name, qty: "1" })), /控制符/);
  for (const qty of ["", " ", "0", "1e1", "1.2", "-1", "10000"])
    assert.match(String(item({ name: "x", qty })), /数量/);
  assert.deepEqual(item({ name: "币".repeat(60), qty: "9999" }), {
    name: "币".repeat(60),
    qty: 9999,
  });
});

test("玩家交易不探测对方库存，赠送或交换不能同名，发出上限十笔", () => {
  const command = propose(snapshot, "b", { name: "绳索", qty: "1" }, { name: "药水", qty: "1" });
  assert.deepEqual(command, {
    op: "offer",
    version: 4,
    actor: "a",
    to: "b",
    give: { name: "绳索", qty: 1 },
    want: { name: "药水", qty: 1 },
  });
  assert.match(
    String(propose(snapshot, "b", { name: "绳索", qty: "1" }, { name: "绳索", qty: "1" })),
    /同名/,
  );
  assert.match(String(propose(snapshot, "a", { name: "绳索", qty: "1" })), /另一位/);
  assert.match(
    String(
      propose(
        {
          ...snapshot,
          offers: Array.from({ length: 10 }, (_, i) => ({ ...snapshot.offers[0], id: String(i) })),
        },
        "b",
        { name: "绳索", qty: "1" },
      ),
    ),
    /10/,
  );
});

test("玩家仅能看到自己背包和涉及自己的交易，DM 可看全部", () => {
  const hidden: Snapshot = {
    ...snapshot,
    me: "b",
    offers: [...snapshot.offers, { id: "2", from: "a", to: "c", give: { name: "x", qty: 1 } }],
  };
  const player = visibleLedger(hidden, false);
  assert.deepEqual(
    player.bags.map((p) => p.id),
    ["b"],
  );
  assert.deepEqual(
    player.pending.map((o) => o.id),
    ["1"],
  );
  assert.deepEqual(
    visibleLedger(snapshot, true).bags.map((p) => p.id),
    ["a", "b"],
  );
});

test("目标库存无论为空还是隐藏都不影响报价；赠送不含 want；不能使用旧卡、过期目标或超量报价", () => {
  const give = { name: "绳索", qty: "2" };
  const want = { name: "绿宝石", qty: "100" };
  const view = { ...snapshot, players: [snapshot.players[0], { id: "b", name: "法师" }] };
  assert.deepEqual(propose(view, "b", give, want), propose(snapshot, "b", give, want));
  assert.deepEqual(propose(view, "b", give), {
    version: 4,
    actor: "a",
    op: "offer",
    to: "b",
    give: { name: "绳索", qty: 2 },
  });
  assert.match(String(propose({ ...view, me: "gone" }, "b", give)), /入座/);
  assert.match(String(propose(view, "gone", give)), /在座/);
  assert.match(String(propose(view, "b", { ...give, qty: "3" })), /足够/);
  assert.match(String(propose(view, "b", give, { ...want, name: "" })), /换取/);
});

test("库存上限按同名合并，双向交割先扣后增，全部换出才腾出一种容量", () => {
  const stock = Array.from({ length: 100 }, (_, i) => ({ name: String(i), qty: 2 }));
  const incoming = { name: "新物品", qty: 1 };
  assert.ok(!available(stock, incoming));
  assert.ok(available(stock, stock[0]));
  assert.ok(capacity(stock, { name: "0", qty: 9997 }));
  assert.ok(!capacity(stock, { name: "0", qty: 9998 }));
  assert.ok(!capacity(stock, incoming));
  assert.ok(!capacity(stock, incoming, { name: "0", qty: 1 }));
  assert.ok(capacity(stock, incoming, stock[0]));
});

function render(view: Snapshot, host = false, busy = false, enabled = false) {
  return renderToStaticMarkup(
    createElement(Ledger, {
      snapshot: view,
      host,
      busy,
      send: async () => true,
      attunement: enabled,
      discardPreview: enabled ? () => undefined : undefined,
    }),
  );
}

test("即使拿到多余数据，玩家视图也不渲染旁人交易或背包；未入座不显示玩家操作", () => {
  const view = {
    ...snapshot,
    players: [
      ...snapshot.players,
      { id: "c", name: "盗贼", items: [{ name: "隐秘戒指", qty: 2 }] },
    ],
    offers: [
      ...snapshot.offers,
      { id: "2", from: "b", to: "c", give: { name: "秘密信物", qty: 1 } },
    ],
  };
  const html = render(view);
  assert.match(html, /拾取到我的背包/);
  assert.match(html, /取消请求/);
  assert.doesNotMatch(html, /隐秘戒指|秘密信物|直接分配|创建掉落|接受并交出|拒绝/);
  const inactive = render({ ...view, me: undefined });
  assert.match(inactive, /请先带卡入座/);
  assert.doesNotMatch(inactive, /button|select|隐秘戒指|秘密信物|绳索|药水/);
  const dm = render({ ...view, me: undefined }, true);
  for (const text of ["隐秘戒指", "秘密信物", "直接分配", "创建掉落"]) assert.ok(dm.includes(text));
  assert.doesNotMatch(dm, /拾取到我的背包|拒绝|取消请求|发送交易请求/);
  assert.match(render(view, true), /拾取到我的背包/);
});

test("收件人看到确切交换数量，缺货仍可拒绝；处理中锁住表单，没有代替发件人取消的入口", () => {
  const view = { ...snapshot, me: "b" };
  const html = render(view);
  assert.match(html, /接受并交出 药水 × 1/);
  assert.match(html, /拒绝/);
  assert.doesNotMatch(html, /取消请求/);
  const empty = render({ ...view, players: view.players.map((p) => ({ ...p, items: [] })) });
  assert.match(empty, /没有足够的交换物品/);
  assert.match(empty, /disabled="">接受并交出/);
  assert.match(empty, /class="p-btn small">拒绝/);
  assert.match(render(view, false, true), /<fieldset[^>]*disabled/);
});

const preview: Preview = {
  id: "abc",
  cardVersion: 7,
  items: [{ name: "绳索", qty: 1 }],
  before: 2,
  after: 3,
};
const selection: Command = { op: "preview", actor: "a", version: 4, items: preview.items };

test("只预览本人明确勾选的库存，可部分转出，不得重复或超量", () => {
  const draft = { name: "绳索", qty: "1" };
  assert.deepEqual(previewCommand(snapshot, [draft]), selection);
  assert.match(String(previewCommand(snapshot, [])), /勾选/);
  assert.match(String(previewCommand(snapshot, [draft, draft])), /一次/);
  assert.match(String(previewCommand(snapshot, [{ ...draft, qty: "3" }])), /库存不足/);
  assert.match(String(previewCommand(snapshot, [{ ...draft, qty: "0" }])), /整数/);
  assert.match(String(previewCommand(snapshot, [{ ...draft, name: "药水" }])), /库存不足/);
  assert.match(String(previewCommand({ ...snapshot, me: undefined }, [draft])), /入座/);
});

test("只接受本人请求匹配的预览；轮询不重置确认，也不能把确认转给新卡或新版本", () => {
  const data = { ...snapshot, version: 5, preview };
  const ready = syncLoot(snapshot, data, selection);
  assert.equal(ready.preview, preview);
  const polled = syncLoot(ready, { ...snapshot, version: 5 });
  assert.deepEqual(writeCommand(polled), {
    op: "confirm",
    actor: "a",
    version: 5,
    id: "abc",
    cardVersion: 7,
  });
  assert.equal(syncLoot(undefined, data).preview, undefined);
  assert.equal(syncLoot(snapshot, { ...data, me: "b" }, selection).preview, undefined);
  assert.equal(
    syncLoot(
      snapshot,
      { ...data, preview: { ...preview, items: [{ name: "绳索", qty: 2 }] } },
      selection,
    ).preview,
    undefined,
  );
  assert.equal(syncLoot(ready, { ...data, version: 6 }).preview, undefined);
  assert.equal(syncLoot(ready, { ...data, me: "b" }).preview, undefined);
  const switched = syncLoot(ready, { ...snapshot, me: "b" });
  assert.equal(switched.me, "b");
  assert.equal(switched.preview, undefined);
  for (const invalid of [
    { id: "" },
    { cardVersion: -1 },
    { before: 100, after: 101 },
    { after: 2 },
  ])
    assert.equal(
      syncLoot(snapshot, { ...data, preview: { ...preview, ...invalid } }, selection).preview,
      undefined,
    );
  assert.equal(syncLoot(ready, { ...data, players: [] }).preview, undefined);
  assert.equal(
    syncLoot(ready, { ...data, players: [{ id: "a", name: "空", items: [] }] }).preview,
    undefined,
  );
  assert.equal(syncLoot(ready, data, writeCommand(ready)).preview, undefined);
});

test("旧能力与未入座的主持不显示写卡私有信息；本人初始无勾选，确认须先看预览", () => {
  const active = {
    ...snapshot,
    preview,
    settlement: { id: "prev", items: [{ name: "私有记录", qty: 2 }], status: "applied" as const },
  };
  assert.doesNotMatch(render(active), /写入我的角色卡|私有记录|如何配置同调/);
  assert.doesNotMatch(
    render({ ...active, me: undefined }, true, false, true),
    /写入我的角色卡|私有记录|如何配置同调/,
  );
  const initial = render(snapshot, false, false, true);
  assert.match(initial, /aria-label="写入 绳索"/);
  assert.match(initial, /disabled="">预览写入/);
  assert.match(initial, /如何配置同调/);
  assert.match(initial, /魔法效果/);
  assert.match(initial, /解除同调/);
  assert.doesNotMatch(initial, /checked=""|写入 药水|确认写入角色卡/);
  const checked = render(active, true, false, true);
  assert.match(checked, /背包行数：2 → 3 \/ 100/);
  assert.match(checked, /取消预览/);
  assert.match(checked, /确认写入角色卡/);
  assert.doesNotMatch(checked, /预览写入|继续完成写卡/);
});

test("断线后只显示本人原记录续办；待核对禁止写卡，冲突可重新预览", () => {
  const settlement = { id: "pending-id", items: preview.items, status: "pending" as const };
  const view = { ...snapshot, me: "b", settlement };
  const result = syncLoot(undefined, view);
  assert.deepEqual(writeCommand(result), {
    op: "recover",
    actor: "b",
    version: 4,
    id: "pending-id",
  });
  assert.equal(writeCommand({ ...result, me: undefined }), undefined);
  const html = render(result, false, false, true);
  assert.match(html, /继续完成写卡/);
  assert.match(html, /disabled="">接受并交出/);
  assert.doesNotMatch(html, /预览写入|确认写入角色卡/);
  const review = { ...view, settlement: { ...settlement, status: "review" as const } };
  assert.equal(writeCommand(review), undefined);
  const paused = render(review, false, false, true);
  assert.match(paused, /待人工核对/);
  assert.doesNotMatch(paused, /继续完成写卡|预览写入|确认写入角色卡/);
  const conflict = render(
    { ...view, settlement: { ...settlement, status: "conflict" } },
    false,
    false,
    true,
  );
  assert.match(conflict, /退回桌内背包/);
  assert.match(conflict, /预览写入/);
});

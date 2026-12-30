import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "../src/api";
import { accountRequests, addTrackAction, type AccountView } from "../src/platform/music/host";
import { MusicAccountList, MusicAccounts } from "../src/platform/music/MusicAccounts";
import { MusicHost } from "../src/platform/music/MusicHost";
import type { MusicAccount, MusicSummary } from "../src/platform/music/protocol";

const summary: MusicSummary = {
  tableId: "table-a",
  module: "example",
  version: 4,
  queueVersion: 2,
  currentId: "a",
  title: "第一首",
  playing: true,
  loop: false,
  position: 0,
  startedAt: "2026-01-01T12:00:00Z",
  serverTime: "2026-01-01T12:00:01Z",
  sourceRevision: "revision-a",
};
const tracks = [
  { id: "a", title: "第一首" },
  { id: "b", title: "第二首" },
];
const accounts: MusicAccount[] = [
  { provider: "disabled", status: "unconfigured", tableIds: [] },
  { provider: "ready", status: "available", tableIds: [] },
  { provider: "local", status: "connected", tableIds: ["other-private-table"] },
  { provider: "outdated", status: "expired", tableIds: [] },
  { provider: "netease", status: "cleanup-only", tableIds: [] },
];
function host(overrides: Partial<ComponentProps<typeof MusicHost>> = {}) {
  return renderToStaticMarkup(
    createElement(MusicHost, {
      tableName: "星河",
      summary,
      expanded: true,
      busy: false,
      queue: { queueVersion: 2, tracks },
      binding: { version: 4, bound: false, scope: null, provider: null },
      accounts,
      problem: "",
      reload: () => assert.fail(),
      command: () => assert.fail(),
      onExpand: () => assert.fail(),
      ...overrides,
    }),
  );
}

test("主持歌单与个人设置折叠时均不展开明细，桌面仍可控制播放与循环", () => {
  const html = host({ expanded: false });
  assert.match(html, /暂停本桌配乐/);
  assert.match(html, /aria-pressed="false"[^>]*>单曲循环/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /第二首|<form|网易云|在本桌使用|<audio/);
  const profile = renderToStaticMarkup(createElement(MusicAccounts));
  assert.match(profile, /aria-expanded="false"[^>]*>音乐账号/);
  assert.doesNotMatch(profile, /读取|登录|<input/);
});

test("当前曲可以从头开始，其他曲可选择；仅已连接账号提供带桌名与用途的手动授权", () => {
  const html = host();
  assert.match(html, /aria-current="true"[^>]*>.*从头开始：第一首/);
  assert.match(html, /选择：第二首/);
  assert.match(html, /移除：第一首/);
  assert.match(html, /在本桌使用local（星河）/);
  assert.equal(html.match(/>在本桌使用<\/button>/g)?.length, 1);
  assert.match(html, /读取你可见的曲目信息，不授予整桌播放权/);
  assert.match(html, /href="\/workspace\/profile#music-accounts"/);
  assert.doesNotMatch(html, /other-private-table|cookie|password|<select|解除本桌关联/i);
  const bound = host({
    accounts: undefined,
    binding: { version: 4, bound: true, provider: "local", scope: "catalog" },
  });
  assert.match(bound, /已关联local/);
  assert.match(bound, /解除本桌关联/);
  assert.doesNotMatch(bound, /在本桌使用/);
});

test("旧歌单不能操作，账号不可用或加载出错不阻断免登录选曲；空单与满单有提示", () => {
  const stale = host({ queue: { queueVersion: 1, tracks }, problem: "请重试" });
  assert.doesNotMatch(stale, /第二首|<form/);
  assert.match(stale, /role="alert".*重新读取/);
  const empty = host({
    queue: { queueVersion: 2, tracks: [] },
    accounts: [],
    summary: { ...summary, playing: false, currentId: null, title: null, startedAt: null },
  });
  assert.match(empty, /disabled=""[^>]*>播放本桌配乐/);
  assert.match(empty, /歌单为空/);
  assert.match(empty, /暂无可关联的账号/);
  assert.match(empty, /添加曲目/);
  const full = host({
    queue: {
      queueVersion: 2,
      tracks: Array.from({ length: 30 }, (_, i) => ({ id: String(i), title: `曲目 ${i}` })),
    },
    accounts: undefined,
    problem: "账号暂不可用",
  });
  assert.match(full, /歌单已满/);
  assert.match(full, /选择：曲目 29/);
  assert.doesNotMatch(full, /在本桌使用/);
});

test("添加曲目清理两端空白；可选曲名留空不传；空输入、超限值不提交", () => {
  assert.deepEqual(addTrackAction({ input: " 123 ", title: " " }), { action: "add", input: "123" });
  assert.deepEqual(addTrackAction({ input: " 123", title: " 开场 " }), {
    action: "add",
    input: "123",
    title: "开场",
  });
  assert.equal(addTrackAction({ input: " ", title: "开场" }), undefined);
  assert.equal(addTrackAction({ input: "1".repeat(501), title: "" }), undefined);
  assert.equal(addTrackAction({ input: "1", title: "长".repeat(101) }), undefined);
});

test("公开曲库仅接受带前缀的正整数编号，不提供账号和分享链接入口", () => {
  const html = host({ library: true, binding: undefined, accounts: undefined });
  assert.match(html, /收起歌单/);
  assert.match(html, /曲库编号/);
  assert.match(html, /library:10001/);
  assert.doesNotMatch(html, /账号|分享链接|正在读取|网易云/);
  for (const input of [
    "10001",
    "library:0",
    "library:01",
    "library:1234567890123456789",
    "library:1a",
    "https://example.org/123",
  ]) {
    assert.equal(addTrackAction({ input, title: "" }, true), undefined);
  }
  for (const input of ["library:10001", "library:123456789012345678"]) {
    assert.deepEqual(addTrackAction({ input: ` ${input} `, title: " 雨声 " }, true), {
      action: "add",
      input,
      title: "雨声",
    });
  }
});

test("个人账号区分五态，无虚构登录入口、原始桌 ID 或凭据；过期和历史登录仍可清理", () => {
  const html = renderToStaticMarkup(
    createElement(MusicAccountList, { accounts, remove: () => assert.fail() }),
  );
  for (const status of ["未配置", "可连接", "已连接", "需重新连接", "仅可清理旧登录"])
    assert.ok(html.includes(status));
  assert.match(html, /已关联 1 桌/);
  assert.match(html, /网易云音乐：清理旧登录/);
  assert.match(html, /outdated：撤销全部关联并移除登录/);
  assert.equal(html.match(/<button/g)?.length, 3);
  assert.doesNotMatch(html, /other-private-table|cookie|password|<input|<a\s/i);
});

test("个人设置首次展开才读，重复读取合并，收起与卸载让旧回包失效", async () => {
  const requests: { signal: AbortSignal; finish: (accounts: MusicAccount[]) => void }[] = [];
  const views: AccountView[] = [];
  const panel = accountRequests((view) => views.push(view), {
    readAccounts: (signal) => new Promise((resolve) => requests.push({ signal, finish: resolve })),
    removeAccount: () => assert.fail(),
  });
  assert.equal(requests.length, 0);
  const old = panel.refresh();
  await panel.refresh();
  assert.equal(requests.length, 1);
  panel.cancel();
  assert.ok(requests[0].signal.aborted);
  const current = panel.refresh();
  requests[1].finish([]);
  await current;
  requests[0].finish(accounts);
  await old;
  assert.deepEqual(views.at(-1)?.accounts, []);
  const pending = panel.refresh();
  panel.dispose();
  requests[2].finish(accounts);
  await pending;
  assert.equal(views.at(-1)?.pending, "read");
});

test("清理需有效回执：失败不误报成功，不回显上游正文，不重复提交或自动重试", async () => {
  const views: AccountView[] = [];
  const removed: string[] = [];
  const panel = accountRequests((view) => views.push(view), {
    readAccounts: () => assert.fail(),
    async removeAccount(provider) {
      removed.push(provider);
      throw new Error("private upstream text");
    },
  });
  await panel.refresh(accounts[1]);
  await Promise.all([panel.refresh(accounts[2]), panel.refresh(accounts[2])]);
  assert.deepEqual(removed, ["local"]);
  assert.equal(views.at(-1)?.notice, undefined);
  assert.match(views.at(-1)?.problem ?? "", /未能确认清理结果/);
  assert.doesNotMatch(JSON.stringify(views), /private upstream text/);
});

test("离开个人设置后收到的清理回执不再发起读取或更新视图", async () => {
  const views: AccountView[] = [];
  let reads = 0;
  let finish!: () => void;
  const panel = accountRequests((view) => views.push(view), {
    async readAccounts() {
      reads++;
      return [];
    },
    removeAccount: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  const pending = panel.refresh(accounts[2]);
  panel.dispose();
  finish();
  await pending;
  assert.equal(reads, 0);
  assert.deepEqual(views, [{ pending: "remove" }]);
});

test("旧登录已清理但复读被限频：保留已确认结果，折叠再展开也需遵守 Retry-After", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const views: AccountView[] = [];
  const calls: string[] = [];
  const panel = accountRequests((view) => views.push(view), {
    async readAccounts() {
      calls.push("read");
      if (calls.length === 2)
        throw new ApiError("private", 429, "TABLE_MUSIC_RATE", undefined, 2000);
      return [];
    },
    async removeAccount(provider) {
      calls.push(provider);
    },
  });
  await panel.refresh(accounts[4]);
  assert.match(views.at(-1)?.notice ?? "", /已清理.*旧登录/);
  assert.match(views.at(-1)?.problem ?? "", /未能读取账号状态.*过于频繁/);
  assert.ok(views.at(-1)?.cooling);
  panel.cancel();
  t.mock.timers.tick(1999);
  await panel.refresh();
  t.mock.timers.tick(1);
  assert.deepEqual(calls, ["netease", "read"]);
  assert.ok(!views.at(-1)?.cooling);
  await panel.refresh();
  assert.deepEqual(calls, ["netease", "read", "read"]);
  assert.deepEqual(views.at(-1)?.accounts, []);
  panel.dispose();
});

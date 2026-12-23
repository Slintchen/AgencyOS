import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError, sessionGeneration } from "../src/api";
import { connect, type State } from "../src/platform/tactical-map/cutscene/channel";
import { Dialogue, Launcher } from "../src/platform/tactical-map/cutscene/Controls";
import { playback } from "../src/platform/tactical-map/cutscene/projection";

const event = {
  id: "cell",
  title: "牢房",
  secretNotes: "主持笔记",
  triggers: [
    { id: "go", type: "manual" },
    { id: "again", type: "manual" },
  ],
  steps: [
    { id: "move", kind: "tactical_action", action: { op: "move" } },
    {
      id: "branch",
      kind: "condition",
      branches: [{ steps: [{ id: "hidden", kind: "presentation", text: "秘密分支" }] }],
      else: { steps: [{ id: "hello", kind: "presentation", text: "你醒了。" }] },
    },
    { id: "end", kind: "presentation", text: "后文" },
  ],
};
const run = {
  eventId: "cell",
  status: "running",
  cursor: 2,
  plan: ["move", "branch", "hello", "end"],
};
const host = { revision: 1, definitions: [event], runs: [run] };
const watched = {
  id: "cell",
  title: "秘密标题",
  status: "running",
  steps: [{ id: "old", text: "已读台词" }],
  currentStep: { id: "active", text: "<现在>" },
};
const player = { revision: 10, runs: [watched] };
const noop = () => {};
const render = (state: State) =>
  renderToStaticMarkup(createElement(Dialogue, { state, send: noop, retry: noop, dismiss: noop }));

test("玩家仅读当前句，不读取标题、历史、等待中、已完成或跳过的对白", () => {
  const view = playback(
    {
      ...player,
      runs: [
        { ...watched, status: "paused" },
        { ...watched, status: "completed" },
        { ...watched, waitUntil: "2025-01-01" },
        { ...watched, skipPresentation: true },
        { ...watched, currentStep: undefined },
      ],
    },
    false,
  );
  assert.deepEqual(view.cues, [{ id: "cell", paused: true, line: watched.currentStep }]);
  const html = render({ view });
  assert.match(html, /已暂停/);
  assert.match(html, /&lt;现在&gt;/);
  assert.doesNotMatch(html, /<button|已读台词|秘密标题|主持笔记/);
  assert.equal(render({ view: playback({ revision: 2, runs: [] }, false) }), "");
  assert.throws(() => playback(host, false));
  assert.throws(() => playback(player, true));
  assert.throws(() =>
    playback({ ...player, runs: [{ ...watched, currentStep: { text: 3 } }] }, false),
  );
});

test("主持按服务端选中的条件分支定位当前句，等待或跳过时不能提前推进", () => {
  const view = playback(host, true);
  assert.deepEqual(view.cues[0]?.line, { id: "hello", text: "你醒了。" });
  assert.doesNotMatch(JSON.stringify(view), /主持笔记|后文|秘密分支/);
  const html = render({ view });
  assert.match(html, /暂停/);
  assert.match(html, /推进对白/);
  assert.match(html, /确认跳过/);
  const paused = (extra: object) =>
    render({ view: playback({ ...host, runs: [{ ...run, status: "paused", ...extra }] }, true) });
  assert.match(paused({}), /disabled=""[^>]*>推进对白/);
  assert.match(paused({ cursor: 0 }), /动作尚未完成/);
  assert.doesNotMatch(paused({ waitUntil: "2020-01-01" }), /你醒了|推进对白/);
  assert.doesNotMatch(paused({ skipPresentation: true }), /你醒了|推进对白|跳过演出/);
});

test("手动入口只列未运行的手动事件，排除已选互斥分支", () => {
  const view = playback(
    {
      ...host,
      definitions: [
        { ...event, branchGroup: "group" },
        { ...event, id: "locked", branchGroup: "group" },
        { ...event, id: "automatic", triggers: [{ id: "arrive", type: "enter_scene" }] },
        { ...event, id: "next" },
      ],
      runs: [{ ...run, status: "completed" }],
    },
    true,
  );
  assert.deepEqual(view.host?.manual, [{ id: "next", title: "牢房", triggerId: "go" }]);
  assert.equal(view.host?.completed, 1);
  assert.equal(view.cues.length, 0);
  const html = renderToStaticMarkup(createElement(Launcher, { view, send: noop }));
  assert.match(html, /手动触发/);
  assert.match(html, /每个事件仅触发一次/);
});

function channel(host: boolean, session = sessionGeneration()) {
  const pending: {
    path: string;
    init: RequestInit;
    resolve: (wire: unknown) => void;
    reject: (error: Error) => void;
  }[] = [];
  const states: State[] = [];
  let reads = 0;
  const client = connect({
    tableId: "a:b",
    host,
    session,
    update: (state) => states.push(state),
    read: async () => {
      reads++;
    },
    request: (path, init) =>
      new Promise((resolve, reject) => pending.push({ path, init, resolve, reject })),
  });
  return { client, pending, states, last: () => states.at(-1), reads: () => reads };
}

test("触发和四项控制使用当前演出修订号，防止重复点击、过期操作和通知重放", async () => {
  const { client, pending, reads, last } = channel(true);
  const load = client.refresh();
  pending[0].resolve({ ...host, revision: 0, runs: [] });
  await load;
  const activate = client.send(0, { id: "cell", triggerId: "go" });
  assert.equal(last()?.busy, true);
  assert.equal(pending[1].path, "/tables/a%3Ab/tactical-events/cell/trigger");
  assert.deepEqual(JSON.parse(String(pending[1].init.body)), { revision: 0, triggerId: "go" });
  await client.send(0, { id: "cell", triggerId: "go" });
  await client.refresh();
  await client.refresh();
  assert.equal(pending.length, 2);
  pending[1].resolve(host);
  await activate;
  await client.send(0, { id: "cell", action: "advance" });
  assert.equal(pending.length, 3);
  assert.equal(pending[2].init.body, undefined);
  pending[2].resolve(host);
  let revision = 1;
  for (const action of ["pause", "resume", "advance", "skip"] as const) {
    const result = client.send(revision, { id: "cell", action });
    const request = pending.at(-1)!;
    assert.equal(request.path, "/tables/a%3Ab/tactical-events/cell/control");
    assert.equal(request.init.method, "POST");
    assert.deepEqual(JSON.parse(String(request.init.body)), { revision, action });
    request.resolve({ ...host, revision: ++revision });
    await result;
  }
  assert.equal(reads(), 5);
  client.close();
});

test("冲突只重新读取进度，不重发操作；断线和角色不匹配时立即清空", async () => {
  const { client, pending, last } = channel(true);
  const load = client.refresh();
  pending[0].resolve(host);
  await load;
  const result = client.send(1, { id: "cell", action: "advance" });
  pending[1].reject(new ApiError("私密错误内容", 409));
  await result;
  assert.equal(last()?.view, undefined);
  assert.equal(pending[2].init.body, undefined);
  pending[2].resolve({ ...host, revision: 2, runs: [{ ...run, cursor: 3 }] });
  await Promise.resolve();
  assert.match(render(last()!), /演出进度已变/);
  assert.match(render(last()!), /后文/);
  assert.doesNotMatch(render(last()!), /私密错误内容|你醒了/);
  client.dismiss();
  const broken = client.refresh();
  pending[3].reject(new Error("offline"));
  await broken;
  assert.match(render(last()!), /重新读取/);
  assert.equal(last()?.view, undefined);
  const mismatched = client.rejoin();
  pending[4].resolve(player);
  await mismatched;
  assert.equal(last()?.view, undefined);
  client.close();
});

test("重连、可见性变化或切换身份后不恢复旧台词，即使响应迟到或修订号相同", async () => {
  const { client, pending, last, states } = channel(false);
  const load = client.refresh();
  pending[0].resolve(player);
  await load;
  assert.equal(last()?.view?.cues.length, 1);
  await client.send(10, { id: "cell", action: "skip" });
  assert.equal(pending.length, 1);
  const earlier = client.refresh();
  const rejoin = client.rejoin();
  assert.equal(last()?.view, undefined);
  assert.equal(pending[1].init.signal?.aborted, true);
  pending[2].resolve({ ...player, runs: [] });
  await rejoin;
  pending[1].resolve(player);
  await earlier;
  assert.deepEqual(last()?.view?.cues, []);
  const before = states.length;
  const late = client.refresh();
  client.close();
  pending[3].resolve(player);
  await late;
  assert.equal(states.length, before);
  const stale = channel(true, sessionGeneration() - 1);
  await stale.client.refresh();
  assert.equal(stale.pending.length, 0);
});

import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { setToken } from "../src/api";
import { draft } from "../src/platform/studio-lab/local";
import { DraftDestination } from "../src/platform/studio-lab/release/DraftDestination";
import { HistoryList, Published } from "../src/platform/studio-lab/release/History";
import {
  listDrafts,
  loadTargets,
  prepareRelease,
  type Target,
} from "../src/platform/studio-lab/release/publication";

const platform = [
  "tables.scenario-studio-v1",
  "tables.scenario-resources-v1",
  "tables.tactical-setup-v1",
];
const module = {
  id: "sample",
  name: "示例规则",
  state: "running",
  offline: false,
  tables: { generic: true, features: { tacticalMap: true } },
  capabilities: ["sample.scenario-studio-v1", "sample.items"],
};
const target: Target = {
  id: module.id,
  name: module.name,
  launch: "generic",
  capabilities: [...platform, ...module.capabilities],
  tacticalMap: true,
};
const adapters = "tables.scenario-adapters-v1";
const managed: Target = {
  ...target,
  launch: "module",
  capabilities: [...target.capabilities, adapters],
};
const saved = { module: target.id, id: crypto.randomUUID(), revision: 1 };
const published = { ...saved, draftId: saved.id, id: crypto.randomUUID() };
const base = "/api/v1/scenario-studio";
const freeze = `${base}/${saved.id}/releases`;
const signal = new AbortController().signal;

function fixture() {
  const manuscript = draft();
  manuscript.chapters[0].blocks[0].text = "描述";
  manuscript.chapters[0].blocks[1].text = "主持备注";
  manuscript.library.push({
    id: "npc",
    name: "路人",
    kind: "人物",
    detail: "身份",
    image: "data:image/png;base64,YWJj",
    requires: ["sample.items"],
  });
  manuscript.chapters[0].resources = ["npc"];
  return manuscript;
}

function mockServer(t: TestContext, respond: (path: string) => Response) {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
  setToken("test-session");
  t.after(() => {
    setToken(null);
    if (storage) Object.defineProperty(globalThis, "sessionStorage", storage);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  const calls: { path: string; method: string; body?: string }[] = [];
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    calls.push({ path, method: init.method ?? "GET", body: init.body as string | undefined });
    return respond(path);
  });
  return calls;
}

test("studio release: preflight reads only capability metadata; other rules cannot grant extensions", async (t) => {
  const other = { ...module, id: "other", capabilities: ["other.items"], offline: true };
  const unavailable = {
    ...module,
    id: "paused",
    state: "failed",
    capabilities: ["paused.scenario-studio-v1"],
  };
  const capabilities = [...platform, ...module.capabilities, "other.items", "offline.snapshot-v1"];
  const calls = mockServer(t, (path) =>
    Response.json({
      data:
        path === "/api/v1/protocol" ? { capabilities } : { modules: [module, other, unavailable] },
    }),
  );
  assert.deepEqual(await loadTargets(signal), [target]);
  const manuscript = fixture();
  const plan = prepareRelease(manuscript, target);
  assert.deepEqual(plan.issues, []);
  assert.deepEqual(calls, [
    { path: "/api/v1/protocol", method: "GET", body: undefined },
    { path: "/api/v1/modules", method: "GET", body: undefined },
  ]);
  capabilities.splice(1, 1);
  await assert.rejects(loadTargets(signal), /章节资源/);
  setToken(null);
  await assert.rejects(loadTargets(signal), /登录/);
  await assert.rejects(plan.confirm(signal), /登录/);
  assert.equal(calls.length, 4);
});

test("STU-05: discovery requires a live, matching adapter; only old servers infer generic support", async (t) => {
  const generic = { ...module, studio: { launch: "generic" } };
  const own = {
    ...module,
    id: "own",
    tables: { generic: false },
    studio: { launch: "module" },
    capabilities: ["own.scenario-studio-v1"],
  };
  let capabilities = [...platform, adapters];
  let modules: unknown[] = [
    generic,
    own,
    module,
    { ...own, studio: undefined },
    { ...own, studio: generic.studio },
    { ...generic, studio: own.studio },
    { ...own, capabilities: [] },
    { ...own, state: "failed" },
    { ...own, id: "bad/id", capabilities: ["bad/id.scenario-studio-v1"] },
  ];
  const calls = mockServer(t, (path) =>
    Response.json({
      data: path.endsWith("/protocol") ? { capabilities } : { modules },
    }),
  );
  assert.deepEqual(
    (await loadTargets(signal)).map(({ id, launch, tacticalMap }) => [id, launch, tacticalMap]),
    [
      ["sample", "generic", true],
      ["own", "module", false],
    ],
  );
  modules = [module, { ...own, studio: undefined }];
  await assert.rejects(loadTargets(signal), /没有正在运行/);
  capabilities = platform;
  modules = [module, own];
  assert.deepEqual(await loadTargets(signal), [target]);
  assert.ok(calls.every((c) => c.method === "GET" && !c.body));
});

test("STU-08 T3: publish one named or differently coded rule under the actual target only", async (t) => {
  const calls = mockServer(t, (path) =>
    Response.json({
      data:
        path === `${base}/check`
          ? { module: target.id, valid: true }
          : path === base
            ? saved
            : published,
    }),
  );
  const destination: Target = {
    ...managed,
    capabilities: [...managed.capabilities, "tables.scenario-rules-v1", "sample.scenario-rules-v1"],
    rules: [{ version: 1, blocks: [], people: [] }],
  };
  const named = { name: "雾港调查" };
  const other = { name: "另一套规则" };
  const alias = { module: "old-code" };
  const book = fixture();
  book.formatVersion = 4;
  book.rules = [{ ...named, primary: true }, other, alias];
  book.chapters[0].id = "old-id";
  book.chapters[0].blocks[0].adaptations = [
    { ...named, version: 1, failure: "惊动守卫" },
    { ...other, version: 1, check: "不要上传" },
    { ...alias, version: 1, check: "询问" },
  ];
  book.library[0].adaptations = [{ ...named, version: 1, stats: "力量 44" }];
  const before = JSON.stringify(book);
  const plan = (choice?: typeof named | typeof alias | "plain", to = destination) =>
    prepareRelease(book, to, undefined, choice);
  assert.deepEqual(plan().rules, [named, other, alias]);
  assert.ok(plan().issues.length);
  assert.ok(plan({ name: "未标记" }).issues.length);
  assert.ok(plan(named, managed).issues.length);
  assert.ok(
    plan(named, { ...destination, rules: [{ ...destination.rules![0], edition: "7e" }] }).issues
      .length,
  );
  assert.equal(calls.length, 0);

  const release = plan(named);
  assert.deepEqual(release.issues, []);
  await release.check(signal);
  await release.confirm(signal);
  assert.deepEqual(
    calls.map((c) => c.path),
    [`${base}/check`, base, freeze],
  );
  const checked = JSON.parse(calls[0].body!);
  assert.deepEqual(JSON.parse(calls[1].body!), checked);
  assert.equal(checked.module, "sample");
  assert.deepEqual(checked.adaptation, {
    module: "sample",
    version: 1,
    blocks: [
      {
        chapterId: checked.chapters[0].id,
        blockId: book.chapters[0].blocks[0].id,
        failure: "惊动守卫",
      },
    ],
    people: [{ resourceId: "npc", stats: "力量 44" }],
  });
  assert.doesNotMatch(calls[0].body!, /雾港调查|另一套规则|old-code|不要上传|询问|old-id/);
  await plan(alias).confirm(signal);
  const remapped = JSON.parse(calls[3].body!).adaptation;
  assert.equal(remapped.module, "sample");
  assert.equal(remapped.blocks[0].check, "询问");
  assert.deepEqual(remapped.people, []);
  assert.doesNotMatch(calls[3].body!, /old-code|惊动守卫|不要上传/);
  await plan("plain", managed).confirm(signal);
  assert.doesNotMatch(calls[5].body!, /adaptation|惊动守卫|力量 44|询问|不要上传/);
  assert.equal(JSON.stringify(book), before);
});

test("STU-05: only explicit check sends content, not the replacement ID; publish reuses remapped chapters", async (t) => {
  const calls = mockServer(t, (path) =>
    Response.json({
      data:
        path === `${base}/check`
          ? { module: target.id, valid: true }
          : path === freeze
            ? { ...published, revision: 2 }
            : { ...saved, revision: 2 },
    }),
  );
  const manuscript = fixture();
  manuscript.chapters[0].id = "old-chapter";
  const plan = prepareRelease(manuscript, managed, { ...saved, title: "旧稿" });
  assert.equal(calls.length, 0);
  const checking = plan.check(signal);
  assert.equal(plan.check(signal), checking);
  await assert.rejects(plan.confirm(signal), /等待服务器检查/);
  await checking;
  assert.equal(plan.uploaded, false);
  assert.equal(plan.draftId, undefined);
  assert.equal(calls.length, 1);
  const { module: checkedModule, ...checked } = JSON.parse(calls[0].body!);
  assert.equal(checkedModule, target.id);
  assert.equal(checked.chapters[0].blocks[1].text, "主持备注");
  assert.notEqual(checked.chapters[0].id, "old-chapter");
  assert.equal(manuscript.chapters[0].id, "old-chapter");
  assert.equal("image" in checked.library[0], false);
  for (const key of ["id", "revision", "info", "rules", "formatVersion"])
    assert.ok(!(key in checked));
  await plan.confirm(signal);
  assert.deepEqual(
    calls.map((c) => [c.method, c.path]),
    [
      ["POST", `${base}/check`],
      ["PUT", `${base}/${saved.id}`],
      ["POST", freeze],
    ],
  );
  assert.deepEqual(JSON.parse(calls[1].body!), { ...checked, revision: 1 });
  assert.deepEqual(JSON.parse(calls[2].body!), { revision: 2 });
});

test("STU-05: no checks on old servers, invalid content or cancellation; validate receipt and session", async (t) => {
  const calls = mockServer(t, () => {
    if (calls.length === 3) setToken("other-session");
    return Response.json({
      data: { module: calls.length === 1 ? "other" : target.id, valid: calls.length !== 2 },
    });
  });
  await assert.rejects(prepareRelease(fixture(), target).check(signal), /不能单独检查/);
  const missing = fixture();
  missing.chapters[0].resources.push("missing");
  await assert.rejects(prepareRelease(missing, managed).check(signal), /不能单独检查/);
  const plan = prepareRelease(fixture(), managed);
  await assert.rejects(plan.check(AbortSignal.abort()), { name: "AbortError" });
  assert.equal(calls.length, 0);
  await assert.rejects(plan.check(signal), /不匹配/);
  await assert.rejects(plan.check(signal), /不匹配/);
  await assert.rejects(plan.check(signal), /登录状态/);
  await assert.rejects(plan.confirm(signal), /登录状态/);
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.path === `${base}/check`));
  assert.equal(plan.uploaded, false);
});

test("STU-05: normal module publication skips the optional check; receipts and history do not launch generic tables", async (t) => {
  const calls = mockServer(t, (path) => Response.json({ data: path === base ? saved : published }));
  const edition = await prepareRelease(fixture(), managed).confirm(signal);
  assert.deepEqual(
    calls.map((c) => c.path),
    [base, freeze],
  );
  const item = { ...published, title: "自管剧本", firstChapterTitle: "第一章" };
  const history = renderToStaticMarkup(
    createElement(HistoryList, {
      catalog: {
        items: [item],
        loading: false,
        error: false,
        nextBefore: undefined,
        loadMore: () => {},
      },
      disabled: false,
      launch: managed.launch,
    }),
  );
  const receipt = renderToStaticMarkup(
    createElement(Published, { edition, target: managed, close: () => {} }),
  );
  for (const markup of [history, receipt]) {
    assert.ok(markup.includes(edition.id));
    assert.match(markup, /复制发布号/);
    assert.doesNotMatch(markup, /用此版开桌|用此版发起调查|前往开桌表单|handoff=|href=/);
  }
});

test("CoC7: only a running module adapter offers investigation handoff in both receipts and history", async (t) => {
  const coc = {
    ...module,
    id: "coc7",
    name: "直面深渊",
    capabilities: ["coc7.scenario-studio-v1"],
    tables: { generic: false },
    studio: { launch: "module" },
  };
  let modules: unknown[] = [coc];
  const calls = mockServer(t, (path) =>
    Response.json({
      data: path.endsWith("/protocol") ? { capabilities: [...platform, adapters] } : { modules },
    }),
  );
  const [destination] = await loadTargets(signal);
  assert.equal(destination.launch, "module");
  const item = { ...published, module: "coc7", title: "雾夜", firstChapterTitle: "码头" };
  const history = renderToStaticMarkup(
    createElement(HistoryList, {
      catalog: {
        items: [item],
        loading: false,
        error: false,
        nextBefore: undefined,
        loadMore: () => {},
      },
      disabled: false,
      launch: destination.launch,
    }),
  );
  const receipt = renderToStaticMarkup(
    createElement(Published, {
      target: destination,
      edition: item,
      close: () => {},
    }),
  );
  for (const markup of [history, receipt]) {
    assert.match(markup, /用此版发起调查/);
    assert.match(markup, /复制发布号/);
    assert.doesNotMatch(markup, /用此版开桌|前往开桌表单|handoff=|href=/);
  }
  assert.equal(calls.length, 2);
  modules = [
    { ...coc, state: "failed" },
    { ...coc, studio: undefined },
    { ...coc, capabilities: [] },
  ];
  await assert.rejects(loadTargets(signal), /没有正在运行/);
  assert.ok(calls.every((call) => call.method === "GET" && !call.body));
});

test("STU-03: choosing a module reads only my draft summaries; no title matching or manuscript upload", async (t) => {
  const mine = { ...saved, title: "同名稿" };
  const other = { ...mine, id: crypto.randomUUID(), revision: 4 };
  const calls = mockServer(t, () =>
    Response.json({
      data: [mine, { ...mine, id: crypto.randomUUID(), module: "other" }, other],
    }),
  );
  assert.deepEqual(await listDrafts(target.id, signal), [mine, other]);
  assert.deepEqual(calls, [{ path: base, method: "GET", body: undefined }]);
});

test("STU-03: cancelled, switched-account and malformed draft lists never supply replacement targets", async (t) => {
  const mine = { ...saved, title: "本人的草稿" };
  const cancelled = new AbortController();
  cancelled.abort();
  let response: unknown = [mine];
  const calls = mockServer(t, () => {
    if (response === null) setToken("changed-session");
    return Response.json({ data: response ?? [mine] });
  });
  await assert.rejects(listDrafts(target.id, cancelled.signal), { name: "AbortError" });
  assert.equal(calls.length, 0);
  for (response of [
    [mine, mine],
    [{ ...mine, title: "X".repeat(257) }],
    [{ ...mine, revision: 0 }],
  ]) {
    await assert.rejects(listDrafts(target.id, signal));
  }
  response = null;
  await assert.rejects(listDrafts(target.id, signal), /登录状态/);
  setToken(null);
  await assert.rejects(listDrafts(target.id, signal), /登录/);
  assert.equal(calls.length, 4);
});

test("STU-03: a new draft is the default; selecting an existing one identifies the whole manuscript being replaced and asks for consent", () => {
  const existing = { ...saved, title: "同名稿", revision: 7 };
  const props = {
    drafts: [{ ...existing, id: crypto.randomUUID() }, existing],
    disabled: false,
    confirmed: false,
    select: () => {},
    confirm: () => {},
  };
  const fresh = renderToStaticMarkup(createElement(DraftDestination, props));
  assert.match(fresh, /<option[^>]*selected[^>]*>新建个人草稿/);
  assert.doesNotMatch(fresh, /整稿替换/);
  const update = renderToStaticMarkup(createElement(DraftDestination, { ...props, existing }));
  assert.match(update, new RegExp(`value="${existing.id}"[^>]*selected`));
  assert.match(update, /整稿替换《同名稿》/);
  assert.match(update, /r7/);
  assert.ok(update.replace(/<[^>]+>/g, "").includes(`草稿编号：${existing.id}`));
  assert.match(update, /我已核对目标，确认整稿替换/);
  assert.doesNotMatch(update, /checked=""/);
});

test("STU-03: historical snapshots and the success receipt offer explicit same-tab form entry, never a public link or an automatic request", (t) => {
  const calls = mockServer(t, () => {
    throw Error("unexpected request");
  });
  const first = { ...published, title: "第一版", firstChapterTitle: "旧序幕" };
  const second = {
    ...first,
    id: crypto.randomUUID(),
    revision: 2,
    title: "新稿",
    firstChapterTitle: "新序幕",
  };
  const records = renderToStaticMarkup(
    createElement(HistoryList, {
      catalog: {
        items: [second, first],
        loading: false,
        error: false,
        nextBefore: first.id,
        loadMore: () => {},
      },
      disabled: false,
      launch: target.launch,
    }),
  );
  assert.match(records, /新稿 · r2 · 首章：新序幕/);
  assert.match(records, /第一版 · r1 · 首章：旧序幕/);
  assert.equal(records.match(/>用此版开桌</g)?.length, 2);
  assert.match(records, /加载更早版本/);
  const receipt = renderToStaticMarkup(
    createElement(Published, { edition: second, target, close: () => {} }),
  );
  assert.ok(receipt.includes(second.id));
  assert.match(receipt, /r2/);
  assert.match(receipt, /前往开桌表单/);
  assert.doesNotMatch(records + receipt, /href=|handoff=/);
  assert.deepEqual(calls, []);
});

test("STU-03: explicit update replaces only the selected draft; freeze retry reuses its new revision", async (t) => {
  const selected = { ...saved, title: "旧名" };
  const updated = { ...selected, title: "新名", revision: 2 };
  const calls = mockServer(t, (path) => {
    if (path === `${base}/${selected.id}`) return Response.json({ data: updated });
    if (calls.length === 2) throw Error("connection lost");
    return Response.json({ data: { ...published, revision: 2 } });
  });
  const manuscript = { ...fixture(), title: "新名" };
  const plan = prepareRelease(manuscript, target, selected);
  assert.equal(calls.length, 0);
  await assert.rejects(plan.confirm(signal), /服务器/);
  assert.equal(plan.uploaded, true);
  assert.deepEqual(await plan.confirm(signal), { id: published.id, revision: 2 });
  assert.deepEqual(
    calls.map((c) => [c.method, c.path]),
    [
      ["PUT", `${base}/${selected.id}`],
      ["POST", freeze],
      ["POST", freeze],
    ],
  );
  const body = JSON.parse(calls[0].body!);
  assert.equal(body.revision, 1);
  assert.equal(body.title, "新名");
  assert.equal(body.chapters[0].blocks[1].text, "主持备注");
  assert.equal(body.library[0].detail, "身份");
  assert.equal("module" in body || "id" in body || "image" in body.library[0], false);
  assert.deepEqual(JSON.parse(calls[1].body!), { revision: 2 });
  assert.deepEqual(calls[1], calls[2]);
});

test("STU-03: never freeze an unexpected draft or revision, or send an update to a different module", async (t) => {
  const selected = { ...saved, title: "原稿" };
  let reply = { ...saved, id: crypto.randomUUID(), revision: 2 };
  const calls = mockServer(t, () => Response.json({ data: reply }));
  for (const invalid of [
    { ...selected, module: "other" },
    { ...selected, id: "bad" },
  ]) {
    await assert.rejects(prepareRelease(fixture(), target, invalid).confirm(signal), /不匹配/);
  }
  assert.equal(calls.length, 0);
  await assert.rejects(prepareRelease(fixture(), target, selected).confirm(signal), /不匹配/);
  reply = { ...saved, revision: 3 };
  await assert.rejects(prepareRelease(fixture(), target, selected).confirm(signal), /不匹配/);
  assert.deepEqual(
    calls.map((c) => c.method),
    ["PUT", "PUT"],
  );
});

test("STU-03: a competing change at update or freeze requires rereading and reconfirming, never automatic retry", async (t) => {
  const selected = { ...saved, title: "原稿" };
  const newer = { ...selected, revision: 3 };
  const conflict = () =>
    Response.json({ error: { code: "STUDIO_REVISION", message: "草稿已更新" } }, { status: 409 });
  const calls = mockServer(t, (path) => {
    if (calls.length === 1 || calls.length === 3) return conflict();
    if (path === base) return Response.json({ data: [newer] });
    if (path === freeze) return Response.json({ data: { ...published, revision: 4 } });
    return Response.json({ data: { ...saved, revision: calls.length === 2 ? 2 : 4 } });
  });
  for (const uploaded of [false, true]) {
    const plan = prepareRelease(fixture(), target, selected);
    await assert.rejects(plan.confirm(signal), /草稿已更新/);
    assert.equal(plan.stale, true);
    assert.equal(plan.uploaded, uploaded);
    await assert.rejects(plan.confirm(signal));
  }
  const [fresh] = await listDrafts(target.id, signal);
  const plan = prepareRelease(fixture(), target, fresh);
  assert.deepEqual(
    calls.map((c) => c.method),
    ["PUT", "PUT", "POST", "GET"],
  );
  assert.deepEqual(await plan.confirm(signal), { id: published.id, revision: 4 });
  assert.equal(plan.draftId, selected.id);
  assert.equal(JSON.parse(calls[4].body!).revision, 3);
});

test("studio release: missing resources, extensions and disabled maps block even a direct confirmation", async (t) => {
  const calls = mockServer(t, () => Response.json({ data: saved }));
  const manuscript = fixture();
  manuscript.chapters[0].resources.push("missing");
  manuscript.library[0].requires = ["other.items"];
  const invalid = prepareRelease(manuscript, target);
  assert.match(invalid.issues.join(" "), /missing/);
  assert.match(invalid.issues.join(" "), /other\.items/);
  const disabled = prepareRelease(draft(true), { ...target, tacticalMap: false });
  assert.match(disabled.issues.join(" "), /未启用战术地图/);
  for (const plan of [invalid, disabled, prepareRelease(fixture())])
    await assert.rejects(plan.confirm(signal), /修正/);
  assert.deepEqual(calls, []);
});

test("studio release: double activation yields one private draft and a matching immutable release only", async (t) => {
  const calls = mockServer(t, (path) => Response.json({ data: path === base ? saved : published }));
  const plan = prepareRelease(fixture(), target);
  assert.equal(calls.length, 0);
  const submitted = plan.confirm(signal);
  assert.equal(plan.confirm(signal), submitted);
  assert.deepEqual(await submitted, { id: published.id, revision: saved.revision });
  assert.equal(plan.confirm(signal), submitted);
  assert.deepEqual(
    calls.map((c) => [c.method, c.path]),
    [
      ["POST", base],
      ["POST", freeze],
    ],
  );
  const body = JSON.parse(calls[0].body!);
  assert.equal(body.module, module.id);
  assert.equal(body.chapters[0].blocks[1].text, "主持备注");
  assert.equal(body.library[0].detail, "身份");
  assert.equal("image" in body.library[0], false);
  assert.equal("id" in body, false);
  assert.deepEqual(JSON.parse(calls[1].body!), { revision: saved.revision });
});

test("studio release: publish the example's complete map, public refs and unlinked materials only after confirmation", async (t) => {
  const calls = mockServer(t, (path) => Response.json({ data: path === base ? saved : published }));
  const manuscript = draft(true);
  const map = manuscript.library.find((r) => r.setup)!;
  map.image = "data:image/png;base64,YWJj";
  const unused = { id: "unused", kind: "线索" as const, name: "备用", detail: "主持私有" };
  manuscript.library.push(unused);
  const plan = prepareRelease(manuscript, target);
  assert.deepEqual(plan.issues, []);
  assert.equal(calls.length, 0);
  await plan.confirm(signal);
  const { library, chapters } = JSON.parse(calls[0].body!);
  const uploadedMap = library.find((r: { id: string }) => r.id === map.id);
  assert.deepEqual(uploadedMap.setup, JSON.parse(JSON.stringify(map.setup)));
  assert.equal("image" in uploadedMap, false);
  assert.deepEqual(library.at(-1), unused);
  assert.deepEqual(chapters[0].publicResources, manuscript.chapters[0].publicResources);
});

test("studio release: manual retry after a lost release response never creates a second draft", async (t) => {
  let lost = true;
  const calls = mockServer(t, (path) => {
    if (path === base) return Response.json({ data: saved });
    if (lost) throw Error("connection lost");
    return Response.json({ data: published });
  });
  const plan = prepareRelease(fixture(), target);
  await assert.rejects(plan.confirm(signal), /服务器/);
  assert.equal(plan.uploaded, true);
  assert.equal(calls.length, 2);
  lost = false;
  assert.equal((await plan.confirm(signal)).id, published.id);
  assert.deepEqual(
    calls.map((c) => c.path),
    [base, freeze, freeze],
  );
  assert.deepEqual(calls[1], calls[2]);
});

test("studio release: reject malformed receipts; preserve legacy ID mapping on an explicit retry", async (t) => {
  let badId = true;
  const calls = mockServer(t, (path) =>
    Response.json({
      data:
        path === base ? (badId ? { ...saved, id: "bad" } : saved) : { ...published, revision: 2 },
    }),
  );
  const manuscript = fixture();
  manuscript.chapters[0].id = "older-book";
  const plan = prepareRelease(manuscript, target);
  await assert.rejects(plan.confirm(signal), /不匹配/);
  assert.equal(plan.uploaded, false);
  badId = false;
  await assert.rejects(plan.confirm(signal), /不匹配/);
  assert.deepEqual(
    calls.map((c) => c.path),
    [base, base, freeze],
  );
  assert.equal(calls[0].body, calls[1].body);
  assert.equal(manuscript.chapters[0].id, "older-book");
});

test("studio release: disposal and a session change between POSTs both stop publication", async (t) => {
  const controller = new AbortController();
  const calls = mockServer(t, () => {
    if (controller.signal.aborted) setToken("other-test-session");
    else controller.abort();
    return Response.json({ data: saved });
  });
  await assert.rejects(prepareRelease(fixture(), target).confirm(controller.signal), {
    name: "AbortError",
  });
  await assert.rejects(prepareRelease(fixture(), target).confirm(signal), /登录/);
  assert.deepEqual(
    calls.map((c) => c.path),
    [base, base],
  );
});

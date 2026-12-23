import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setToken } from "../src/api";
import { draft } from "../src/platform/studio-lab/local";
import {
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
  capabilities: [...platform, ...module.capabilities],
  tacticalMap: true,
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

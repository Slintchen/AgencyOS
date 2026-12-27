import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { registerMusicAccounts } from "../src/coc7/music-account.js";
import { moduleStorage } from "../src/platform/storage.js";
import { musicDatabase } from "./fixtures/music-store.js";

test("CoC7 music: catalog is public metadata only; no raw account or upstream methods", async (t) => {
  const storage = moduleStorage(await musicDatabase(t), { id: "coc7" });
  const app = Fastify();
  t.after(() => app.close());
  const requests: string[] = [];
  const source = await registerMusicAccounts(app, storage, {
    apiUrl: "https://fixture.invalid",
    cookieKey: "",
    fetcher: async (input, init) => {
      const url = new URL(String(input));
      requests.push(url.pathname);
      assert.equal(init?.body, undefined);
      if (url.pathname === "/song/detail")
        return Response.json({ songs: [{ name: "fixture", internal: true }] });
      return Response.json({
        data: [
          {
            id: "123",
            freeTrialInfo: { start: 0, end: 30 },
            code: 200,
            url: "https://mock.music.126.net/test",
          },
        ],
      });
    },
  });
  assert.deepEqual(Object.keys(source).sort(), [
    "catalog",
    "cleanup",
    "legacySource",
    "provider",
    "providerConfigured",
    "revision",
  ]);
  assert.deepEqual(Object.keys(source.cleanup).sort(), ["inspect", "provider", "remove"]);
  assert.equal(source.cleanup.provider, "netease");
  const accounts = storage.collection<{
    _id: string;
    encrypted: { data: string };
    nickname: string;
  }>("coc7MusicAccounts");
  await accounts.insertOne({ _id: "former", encrypted: { data: "marker" }, nickname: "marker" });
  assert.deepEqual(await source.cleanup.inspect("former"), { status: "cleanup-only" });
  assert.equal(await source.cleanup.remove("former"), undefined);
  assert.deepEqual(await source.cleanup.inspect("former"), { status: "unconfigured" });
  assert.deepEqual(requests, []);
  assert.deepEqual(Object.keys(source.catalog).sort(), ["describe", "parse"]);
  const ref = source.catalog.parse("123")!;
  assert.deepEqual(await source.catalog.describe(ref), { title: "fixture" });
  await assert.rejects(
    source.legacySource("fixture", ref.ref, async () => {}),
    {
      code: "COC_MUSIC_UNAVAILABLE",
      status: 503,
    },
  );
  assert.deepEqual(requests, ["/song/detail", "/song/url/v1"]);
});

test("CoC7 music: temporary failure preserves manual controls and returns no upstream diagnostics", async (t) => {
  const storage = moduleStorage(await musicDatabase(t), { id: "coc7" });
  const app = Fastify();
  t.after(() => app.close());
  const source = await registerMusicAccounts(app, storage, {
    apiUrl: "https://fixture.invalid",
    cookieKey: "",
    fetcher: async () => {
      throw new Error("private upstream context");
    },
  });
  assert.deepEqual(await source.catalog.describe(source.catalog.parse("123")!), {
    title: "网易云歌曲 123",
  });
  await assert.rejects(
    source.legacySource("fixture", "123", async () => {}),
    {
      status: 503,
      code: "COC_MUSIC_PROVIDER",
      message: "音乐服务暂时不可用，请稍后重试。",
    },
  );
});

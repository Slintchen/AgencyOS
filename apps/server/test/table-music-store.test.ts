import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { defaultMusicStore } from "../src/platform/music/store.js";
import { emptyMusic } from "../src/platform/music/kernel.js";
import { moduleStorage } from "../src/platform/storage.js";
import { musicDatabase, testMusicStore } from "./fixtures/music-store.js";

testMusicStore("example", (db) => ({
  store: defaultMusicStore(db, "example"),
  catalog: {
    parse: (ref) => ({ provider: "signal", ref }),
    describe: async () => ({ title: "signal" }),
  },
}));

test("music: default collection is reserved and rejects mismatched ownership", async (t) => {
  const db = await musicDatabase(t);
  assert.throws(() => moduleStorage(db, { id: "table" }).collection("tableMusicStates"));
  const store = defaultMusicStore(db, "example");
  const tableId = randomUUID();
  const receipt = { operationId: randomUUID(), digest: "test" };
  const next = { ...emptyMusic("example", tableId), version: 1 };
  assert.ok(await store.commit(next, receipt));
  await assert.rejects(store.commit({ ...next, module: "different" }, receipt), {
    reason: "unavailable",
  });
  const other = defaultMusicStore(db, "different");
  await assert.rejects(other.read(tableId), { reason: "unavailable" });
  assert.equal(
    await other.commit(
      { ...next, module: "different", version: 2 },
      { ...receipt, operationId: randomUUID() },
    ),
    false,
  );
  assert.equal((await store.read(tableId)).state.version, 1);
});

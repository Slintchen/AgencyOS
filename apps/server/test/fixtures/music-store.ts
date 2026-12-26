import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { MongoClient, type Db } from "mongodb";
import type { AuthUser } from "../../src/platform/accounts.js";
import { createMusicControls, type MusicAdapter } from "../../src/platform/music/service.js";
import { createTableService, type TableProjection } from "../../src/platform/tables.js";

export async function musicDatabase(t: TestContext) {
  const client = new MongoClient(process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017");
  await client.connect();
  const db = client.db("test_table_music_" + randomUUID().replaceAll("-", ""));
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await client.close();
    }
  });
  return db;
}

export const host: AuthUser = {
  id: randomUUID(),
  displayName: "Host",
  email: "h@example.invalid",
  role: "player",
};
export const player = { ...host, id: randomUUID() };
export const observer: AuthUser = { ...host, id: randomUUID(), role: "gm" };

export function testMusicStore(module: string, build: (db: Db) => MusicAdapter) {
  test(`music/${module}: independent tables, first-write race, receipts and a single notification`, async (t) => {
    const db = await musicDatabase(t);
    const adapter = build(db);
    const id = randomUUID(),
      other = randomUUID();
    const notices: string[] = [];
    let owner = host.id;
    const controls = createMusicControls(
      module,
      async (tableId) => ({
        module,
        table: { id: tableId, module, hostIds: [owner], status: "active" },
        of: (user) => ({ host: user.id === owner, member: user.id === player.id }),
      }),
      { ...adapter, changed: (tableId) => notices.push(tableId) },
    );
    const add = {
      action: "add",
      input: "123",
      title: "first",
      operationId: randomUUID(),
      version: 0,
    } as const;
    const write = () => controls.control(id, host, () => add);
    assert.equal((await controls.read(id, player)).state.version, 0);
    assert.deepEqual(await db.listCollections().toArray(), []);
    const [a, b] = await Promise.all([write(), write()]);
    assert.deepEqual(a, b);
    assert.equal(a.state.version, 1);
    assert.equal(a.state.queueVersion, 1);
    assert.deepEqual(notices, [id]);
    await assert.rejects(
      controls.control(id, host, () => ({ ...add, title: "changed" })),
      { reason: "conflict" },
    );
    const race = await Promise.allSettled(
      ["pause", "play"].map((action) =>
        controls.control(id, host, () => ({
          action: action as "play" | "pause",
          operationId: randomUUID(),
          version: 1,
        })),
      ),
    );
    assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
    const lost = race.find((r) => r.status === "rejected");
    assert.equal(lost?.reason.reason, "stale");
    assert.equal((await write()).state.version, 2);
    assert.deepEqual(notices, [id, id]);
    const restarted = build(db).store;
    const persisted = await restarted.read(id);
    assert.equal(persisted.state.currentId, a.state.currentId);
    assert.equal(persisted.state.queueVersion, 1);
    assert.equal(persisted.receipt, undefined);
    assert.match((await restarted.read(id, add.operationId)).receipt!, /^v1:/);
    assert.equal((await controls.read(other, host)).state.version, 0);
    assert.notEqual(
      (await controls.control(other, host, () => add)).state.currentId,
      a.state.currentId,
    );
    owner = observer.id;
    await assert.rejects(write(), { reason: "seat" });
    await assert.rejects(
      controls.control(id, observer, () => add),
      { reason: "conflict" },
    );
  });

  test(`music/${module}: real seats, observer exclusion and host recheck after metadata`, async (t) => {
    const db = await musicDatabase(t);
    let ready = true;
    const tables = await createTableService(db, { ready: () => ready });
    const table: TableProjection = {
      id: randomUUID(),
      module,
      kind: "example",
      title: "demo",
      status: "active",
      createdBy: host.id,
      createdAt: new Date(),
      hostIds: [host.id],
      participantIds: [player.id],
    };
    tables.registerModule({
      id: module,
      load: async (id) => (table.id === id ? table : null),
      transferHost: async () => "missing",
    });
    await tables.sync(table);
    const adapter = build(db);
    const controls = createMusicControls(module, tables.seats, {
      ...adapter,
      catalog: {
        ...adapter.catalog,
        async describe() {
          table.hostIds = [observer.id];
          return { title: "not committed" };
        },
      },
    });
    const read = (user: AuthUser) => controls.read(table.id, user);
    const add = (user: AuthUser) =>
      controls.control(table.id, user, () => ({
        version: 0,
        operationId: randomUUID(),
        action: "add",
        input: "123",
      }));
    assert.equal((await tables.seats(table.id))!.of(observer).viewer, true);
    await assert.rejects(read(observer), { reason: "seat" });
    await assert.rejects(add(player), { reason: "host" });
    await assert.rejects(
      createMusicControls("foreign", tables.seats, adapter).read(table.id, host),
      { reason: "missing" },
    );
    table.status = "recruiting";
    await assert.rejects(read(host), { reason: "recruiting" });
    table.status = "active";
    await assert.rejects(add(host), { reason: "seat" });
    assert.equal((await read(player)).state.version, 0);
    table.participantIds = [];
    await assert.rejects(read(player), { reason: "seat" });
    for (const status of ["settling", "ended"] as const) {
      table.status = status;
      assert.equal((await read(observer)).state.playing, false);
      await assert.rejects(add(observer), { reason: "closed" });
    }
    ready = false;
    await assert.rejects(read(observer), { reason: "missing" });
  });
}

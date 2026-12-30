import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { Server } from "socket.io";
import { buildApp } from "../src/app.js";
import { coc7Module } from "../src/coc7/module.js";
import { createTableChannel, tableRoom } from "../src/platform/realtime.js";
import { createTableService, type TableProjection } from "../src/platform/tables.js";
import { defineModule, sdkVersion } from "../src/sdk/index.js";
import { host, musicDatabase, observer, player } from "./fixtures/music-store.js";

const tableFor = (): TableProjection => ({
  id: randomUUID(),
  module: "example",
  kind: "table",
  title: "test",
  status: "active",
  hostIds: [host.id],
  participantIds: [player.id],
  createdBy: host.id,
  createdAt: new Date(),
});

test("music delivery rechecks seats and status in the queue, not when enqueued", async (t) => {
  const tables = await createTableService(await musicDatabase(t));
  const table = tableFor();
  const { id: tableId, module } = table;
  tables.registerModule({
    id: module,
    load: async () => table,
    transferHost: async () => "missing",
  });
  await tables.sync(table);

  const received: string[] = [];
  const left = new Set<string>();
  const sockets = [host, player, observer].map((user) => ({
    data: { user },
    emit: () => received.push(user.id),
    leave: () => left.add(user.id),
  }));
  const io = {
    in(room: string) {
      assert.equal(room, tableRoom(tableId));
      return { fetchSockets: async () => sockets.filter((s) => !left.has(s.data.user.id)) };
    },
  } as unknown as Server;
  const channel = createTableChannel(io, tables, { spectators: () => true, log() {} });
  const summary = { tableId, module, playing: true };
  const send = (payload = summary) =>
    channel.emit(module, tableId, "seats", "table:music", payload, "throw");
  await send();
  assert.deepEqual(received.splice(0), [host.id, player.id]);
  assert.equal(left.has(observer.id), false);

  // A GM who was playing becomes an observer; the other player leaves outright.
  table.participantIds = [player.id, observer.id];
  await tables.sync(table);
  await send();
  assert.deepEqual(received.splice(0), [host.id, player.id, observer.id]);
  const queued = send();
  table.participantIds = [];
  await queued;
  assert.deepEqual(received.splice(0), [host.id]);
  assert.deepEqual([...left], [player.id]);
  await channel.emit(module, tableId, "table", "table:message", {}, "throw");
  assert.deepEqual(received.splice(0), [host.id, observer.id]);

  await channel.emit("other", tableId, "seats", "table:music", summary, "throw");
  await channel.emit(module, tableId, "table", "table:music", summary, "throw");
  await send({ ...summary, module: "other" });
  await send({ ...summary, tableId: randomUUID() });
  assert.deepEqual(received, []);
  for (const status of ["recruiting", "settling", "ended"] as const) {
    const play = send();
    table.status = status;
    await play;
    assert.deepEqual(received, []);
    await send({ ...summary, playing: false });
    assert.deepEqual(received.splice(0), status === "recruiting" ? [] : [host.id]);
  }
});

test("music cleanup is best effort on hand-over and closure, never on ordinary active sync", async (t) => {
  const table = tableFor();
  const changes: string[] = [];
  const ended: string[] = [];
  const tables = await createTableService(await musicDatabase(t), {
    async musicChanged(id, module) {
      changes.push(`${module}:${id}`);
      throw new Error("cleanup unavailable");
    },
    async ended(id) {
      ended.push(id);
    },
  });
  tables.registerModule({
    id: table.module,
    load: async () => table,
    transferHost: async (_, user) => (user.id === player.id ? "played" : "moved"),
  });
  const adapter = tables.module(table.module)!;
  await tables.sync(table);
  assert.equal(await adapter.transferHost(table.id, player), "played");
  assert.deepEqual(changes, []);
  assert.equal(await adapter.transferHost(table.id, observer), "moved");
  const key = `${table.module}:${table.id}`;
  await tables.sync({ ...table, musicHostTerm: 1, version: 1 });
  assert.deepEqual(changes, [key]);
  await tables.sync({ ...table, status: "settling", version: 2 });
  await tables.sync({ ...table, status: "ended", version: 3 });
  assert.deepEqual(changes, [key, key, key]);
  assert.deepEqual(ended, [table.id]);
});

test("CoC7 and generic tables advance the private term once per real host change, including ABA", async (t) => {
  const generic = defineModule({
    id: "example",
    name: "Example",
    version: "1.0.0",
    sdk: sdkVersion,
    routePrefixes: ["/example"],
    capabilities: [],
    tables: { openHosting: false, generic: {} },
    dice: { freeRolls: false },
    async register() {
      return {};
    },
  });
  // Register the real adapters, but never listen on a port or connect a socket.
  const { app, db, tables } = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName: "test_music_seats_" + randomUUID().replaceAll("-", ""),
    modules: [coc7Module, generic],
    installed: [],
    themes: [],
    logger: false,
  });
  t.after(async () => {
    try {
      assert.match(db.databaseName, /^test_music_seats_[a-f0-9]{32}$/);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  for (const module of [coc7Module.id, generic.id]) {
    const coc = module === coc7Module.id;
    const docs = db.collection<{
      _id: string;
      version: number;
      status: string;
      musicHostTerm?: number;
      playedBy: string[];
      createdBy: string;
    }>(coc ? "coc7Scenarios" : "genericTables");
    const { id, ...table } = tableFor();
    const key = { _id: id };
    await docs.insertOne({
      ...key,
      ...(coc ? { keeperId: host.id, participants: [] } : table),
      status: "active",
      version: 8,
      createdBy: host.id,
      playedBy: [player.id],
    });
    const adapter = tables.module(module)!;
    const term = async () => (await tables.seats(id))?.table.musicHostTerm;
    assert.equal(await term(), 0);
    assert.equal(await adapter.transferHost(id, player), "played");
    assert.equal(await adapter.transferHost(id, host), "moved");
    assert.equal((await docs.findOne(key))?.musicHostTerm, undefined);
    const move = () => adapter.transferHost(id, observer);
    assert.deepEqual(await Promise.all([move(), move()]), ["moved", "moved"]);
    assert.equal(await move(), "moved");
    assert.equal(await term(), 1);
    await docs.updateOne(key, { $inc: { version: 1 } });
    await tables.refresh(module, id);
    assert.equal(await term(), 1);
    assert.equal(await adapter.transferHost(id, host), "moved");
    assert.equal(await term(), 2);
    assert.deepEqual((await adapter.load(id))?.hostIds, [host.id]);
    assert.equal((await docs.findOne(key))?.version, 11);
    assert.equal("musicHostTerm" in (await tables.get(id))!, false);
    await docs.updateOne(key, { $set: { status: coc ? "completed" : "ended" } });
    assert.equal(await move(), "ended");
    assert.equal(await term(), 2);
  }
});

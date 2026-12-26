import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { buildApp, type AppOptions } from "../src/app.js";
import { hashPassword } from "../src/platform/accounts.js";
import { coc7Module } from "../src/coc7/module.js";
import { defineModule, sdkVersion, type ModuleContext } from "../src/sdk/index.js";
import diceChat from "../../../examples/modules/dice-chat/index.js";

// The clue board of generic tables: everyone at the table draws, edits and removes their own
// objects, hosts everything; changes are numbered, pushed and caught up on with `since`.
const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const password = "board-password";

type Account = { token: string; user: { id: string; displayName: string } };

async function serve(t: test.TestContext, options: AppOptions) {
  const dbName = "triangle_board_" + randomUUID().replaceAll("-", "");
  const built = await buildApp({ mongoUri, dbName, logger: false, ...options });
  const { app, db } = built;
  const sockets: Socket[] = [];
  t.after(async () => {
    for (const s of sockets) {
      s.removeAllListeners();
      s.disconnect();
    }
    try {
      assert.match(db.databaseName, /^triangle_board_[a-f0-9]{32}$/);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const req = (method: string, path: string, token?: string, payload?: unknown) =>
    app.inject({
      method: method as "GET",
      url: "/api/v1" + path,
      headers: token ? { authorization: "Bearer " + token } : {},
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const data = (r: Awaited<ReturnType<typeof req>>, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };
  const fails = (r: Awaited<ReturnType<typeof req>>, status: number, code: string) => {
    assert.equal(r.statusCode, status, r.body);
    assert.equal(r.json().error.code, code, r.body);
  };
  const account = async (name: string, role: "gm" | "player" = "player"): Promise<Account> => {
    const email = name + "@board.test";
    if (role === "gm")
      await db.collection("users").insertOne({
        _id: randomUUID() as any,
        email,
        displayName: name,
        role,
        passwordHash: await hashPassword(password),
        createdAt: new Date(),
      });
    else
      data(
        await req("POST", "/auth/register", undefined, { email, displayName: name, password }),
        201,
      );
    return data(await req("POST", "/auth/login", undefined, { email, password }));
  };
  let address: string | undefined;
  const connect = async (who: Account) => {
    address ??= await app.listen({ host: "127.0.0.1", port: 0 });
    const socket = io(address, {
      auth: { token: who.token },
      autoConnect: false,
      reconnection: false,
      transports: ["websocket"],
    });
    sockets.push(socket);
    const changes: any[] = [];
    socket.on("table:board", (n: any) => changes.push(n));
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", () => resolve());
      socket.once("connect_error", reject);
      socket.connect();
    });
    const join = (tableId: string) =>
      new Promise<{ ok: boolean; error?: string }>((resolve, reject) =>
        socket
          .timeout(5000)
          .emit("table:join", { tableId }, (e: Error | null, ack: any) =>
            e ? reject(e) : resolve(ack),
          ),
      );
    return { socket, changes, join };
  };
  return { ...built, req, data, fails, account, connect };
}

const waitUntil = async (ok: () => boolean, what: string) => {
  const until = Date.now() + 5000;
  while (!ok()) {
    if (Date.now() > until) throw new Error("timed out waiting for " + what);
    await new Promise((r) => setTimeout(r, 20));
  }
};

const stroke = (x = 0, y = 0) => ({
  id: randomUUID(),
  kind: "stroke",
  x,
  y,
  points: [0, 0, 0.2, 10, 5, 0.6, 20, 8, 0.9],
  pressure: true,
  color: "#1f2937",
  width: 4,
});
const rect = (x = 0, y = 0, w = 100, h = 60) => ({
  id: randomUUID(),
  kind: "rect",
  x,
  y,
  w,
  h,
  color: "#2563eb",
  width: 2,
  fill: null,
});
const card = (x = 0, y = 0, title = "线索") => ({
  id: randomUUID(),
  kind: "card",
  x,
  y,
  w: 220,
  h: 150,
  title,
  body: "管家说他十点就睡了。",
  color: "#fef3c7",
});
const link = (from: string, to: string) => ({
  id: randomUUID(),
  kind: "link",
  from,
  to,
  color: "#c81e1e",
});
const put = (object: unknown) => ({ op: "put", object });

test(
  "线索板：桌上的人画、改、删自己的对象，主持人管全部，按序号推送和补齐",
  {
    timeout: 120000,
  },
  async (t) => {
    const { req, data, fails, account, connect } = await serve(t, {
      modules: [coc7Module],
      installed: [diceChat],
    });
    const gm = await account("cb-gm", "gm");
    const watcher = await account("cb-watcher", "gm");
    const player = await account("cb-player");
    const outsider = await account("cb-outsider");

    const modules = data(await req("GET", "/modules", player.token)).modules;
    assert.equal(modules.find((m: any) => m.id === "dice-chat").tables.board, true);
    assert.equal(modules.find((m: any) => m.id === "coc7").tables.board, true);
    assert.ok(data(await req("GET", "/protocol")).capabilities.includes("tables.board-v1"));

    const table = data(
      await req("POST", "/tables", gm.token, { module: "dice-chat", title: "有线索板的桌" }),
      201,
    );
    const at = "/tables/" + table.id + "/board";
    data(await req("POST", "/tables/" + table.id + "/join", player.token, {}));
    assert.deepEqual(data(await req("GET", at, player.token)), {
      tableId: table.id,
      seq: 0,
      locked: false,
      reset: true,
      objects: [],
      deleted: [],
    });
    fails(await req("GET", at, outsider.token), 403, "TABLE_READ_FORBIDDEN");
    const live = await connect(player);
    assert.deepEqual(await live.join(table.id), { ok: true });

    // A player draws; the change is numbered and pushed with its objects.
    const line = stroke(-50, -50);
    const box = rect(100, 100);
    const a = card(-400, -300, "管家");
    const first = data(
      await req("POST", at + "/ops", player.token, { ops: [put(line), put(box), put(a)] }),
    );
    assert.equal(first.seq, 1);
    assert.deepEqual(first.rejected, []);
    assert.deepEqual(
      first.objects.map((o: any) => o.id),
      [line.id, box.id, a.id],
    );
    const drawn = first.objects[0];
    assert.deepEqual(drawn.points, line.points);
    assert.equal(drawn.pressure, true);
    assert.equal(drawn.createdBy, player.user.id);
    assert.equal(drawn.seq, 1);
    await waitUntil(() => live.changes.length === 1, "the first change");
    assert.equal(live.changes[0].seq, 1);
    assert.equal(live.changes[0].module, "dice-chat");
    assert.equal(live.changes[0].objects.length, 3);

    // The host pins a card and strings it to the player's.
    const b = card(200, -300, "园丁");
    const string = link(a.id, b.id);
    const second = data(await req("POST", at + "/ops", gm.token, { ops: [put(b), put(string)] }));
    assert.equal(second.seq, 2);
    assert.equal(second.objects[1].from, a.id);

    // Platform GMs who only watch read the board but do not draw.
    assert.equal(data(await req("GET", at, watcher.token)).objects.length, 5);
    fails(
      await req("POST", at + "/ops", watcher.token, { ops: [put(stroke())] }),
      403,
      "BOARD_WRITE_FORBIDDEN",
    );

    // Players change only their own objects; hosts change anything.
    const notMine = data(
      await req("POST", at + "/ops", player.token, {
        ops: [{ op: "patch", id: b.id, set: { title: "改了" } }],
      }),
    );
    assert.equal(notMine.seq, 2);
    assert.deepEqual(notMine.objects, []);
    assert.equal(notMine.rejected[0].code, "BOARD_NOT_OWNER");
    assert.equal(notMine.rejected[0].index, 0);
    const moved = data(
      await req("POST", at + "/ops", player.token, {
        ops: [{ op: "patch", id: box.id, set: { x: 150, y: 120 } }],
      }),
    );
    assert.equal(moved.seq, 3);
    assert.equal(moved.objects[0].x, 150);
    assert.equal(moved.objects[0].w, 100);
    const hostEdit = data(
      await req("POST", at + "/ops", gm.token, {
        ops: [{ op: "patch", id: a.id, set: { body: "主持人补充：他撒谎了。" } }],
      }),
    );
    assert.equal(hostEdit.objects[0].createdBy, player.user.id);
    assert.equal(hostEdit.objects[0].updatedBy, gm.user.id);

    // Operations that cannot apply are left out and named; the others apply.
    const mixed = data(
      await req("POST", at + "/ops", player.token, {
        ops: [
          put(rect(990, 0, 50, 50)),
          { op: "patch", id: box.id, set: { x: 950 } },
          { op: "patch", id: box.id, set: { text: "矩形没有文字" } },
          put({ ...card(0, 0), id: box.id }),
          put(link(a.id, box.id)),
          { op: "patch", id: randomUUID(), set: { x: 1 } },
          put(stroke(10, 10)),
        ],
      }),
    );
    assert.deepEqual(
      mixed.rejected.map((r: any) => [r.index, r.code]),
      [
        [0, "BOARD_OUT_OF_RANGE"],
        [1, "BOARD_OUT_OF_RANGE"],
        [2, "BOARD_INVALID"],
        [3, "BOARD_KIND"],
        [4, "BOARD_LINK_TARGET"],
        [5, "BOARD_OBJECT_NOT_FOUND"],
      ],
    );
    assert.equal(mixed.seq, 5);
    assert.equal(mixed.objects.length, 1);
    for (const r of mixed.rejected) assert.equal(typeof r.message, "string");

    // Requests that are not operations at all are refused whole.
    fails(
      await req("POST", at + "/ops", player.token, { ops: [put({ ...stroke(), color: "red" })] }),
      400,
      "VALIDATION_ERROR",
    );
    fails(await req("POST", at + "/ops", player.token, { ops: [] }), 400, "VALIDATION_ERROR");

    // Catching up: what changed after a number, and what was removed.
    const since = data(await req("GET", at + "?since=2", player.token));
    assert.equal(since.reset, false);
    assert.equal(since.seq, 5);
    assert.deepEqual(
      since.objects.map((o: any) => o.id).sort(),
      [box.id, a.id, mixed.objects[0].id].sort(),
    );
    // Removing a card takes the strings on it, whoever drew them.
    const removed = data(
      await req("POST", at + "/ops", player.token, { ops: [{ op: "delete", id: a.id }] }),
    );
    assert.equal(removed.seq, 6);
    assert.deepEqual(removed.deleted.sort(), [a.id, string.id].sort());
    // Removing what is gone is done already: nothing changes.
    const again = data(
      await req("POST", at + "/ops", player.token, { ops: [{ op: "delete", id: a.id }] }),
    );
    assert.equal(again.seq, 6);
    assert.deepEqual(again.rejected, []);
    // A removed object stays removed.
    assert.equal(
      data(await req("POST", at + "/ops", player.token, { ops: [put(a)] })).rejected[0].code,
      "BOARD_OBJECT_NOT_FOUND",
    );
    const afterRemoval = data(await req("GET", at + "?since=5", watcher.token));
    assert.deepEqual(afterRemoval.deleted.sort(), [a.id, string.id].sort());
    assert.deepEqual(afterRemoval.objects, []);
    const hostRemoves = data(
      await req("POST", at + "/ops", gm.token, { ops: [{ op: "delete", id: line.id }] }),
    );
    assert.deepEqual(hostRemoves.deleted, [line.id]);
    assert.equal(
      data(await req("POST", at + "/ops", player.token, { ops: [{ op: "delete", id: b.id }] }))
        .rejected[0].code,
      "BOARD_NOT_OWNER",
    );

    // Hosts lock the board: only they change it until it is unlocked.
    fails(
      await req("PUT", at + "/lock", player.token, { locked: true }),
      403,
      "TABLE_HOST_REQUIRED",
    );
    const locked = data(await req("PUT", at + "/lock", gm.token, { locked: true }));
    assert.equal(locked.locked, true);
    assert.equal(locked.seq, 8);
    fails(
      await req("POST", at + "/ops", player.token, { ops: [put(stroke())] }),
      409,
      "BOARD_LOCKED",
    );
    assert.equal(
      data(await req("POST", at + "/ops", gm.token, { ops: [put(stroke(5, 5))] })).seq,
      9,
    );
    assert.equal(data(await req("PUT", at + "/lock", gm.token, { locked: false })).locked, false);
    assert.equal(data(await req("GET", at, player.token)).locked, false);
    await waitUntil(() => live.changes.some((c) => c.seq === 10), "the unlock");
    assert.deepEqual(
      live.changes.map((c) => c.seq),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    );

    // Clearing removes everything: reads since before it start over.
    fails(await req("DELETE", at, player.token), 403, "TABLE_HOST_REQUIRED");
    const cleared = data(await req("DELETE", at, gm.token));
    assert.equal(cleared.reset, true);
    assert.equal(cleared.seq, 11);
    const fresh = data(await req("GET", at + "?since=4", player.token));
    assert.equal(fresh.reset, true);
    assert.deepEqual(fresh.objects, []);
    await waitUntil(() => live.changes.some((c) => c.seq === 11), "the clearing");
    assert.equal(live.changes.at(-1).reset, true);
    // A number ahead of the board (a client that knew another board) also starts over.
    assert.equal(data(await req("GET", at + "?since=99", player.token)).reset, true);

    // After the end the board stays to read; nothing changes it but a host clearing it.
    data(await req("POST", at + "/ops", player.token, { ops: [put(stroke())] }));
    data(await req("POST", "/tables/" + table.id + "/start", gm.token, {}));
    data(await req("POST", "/tables/" + table.id + "/end", gm.token, {}));
    fails(
      await req("POST", at + "/ops", player.token, { ops: [put(stroke())] }),
      409,
      "TABLE_STATUS",
    );
    fails(await req("POST", at + "/ops", gm.token, { ops: [put(stroke())] }), 409, "TABLE_STATUS");
    fails(await req("PUT", at + "/lock", gm.token, { locked: true }), 409, "TABLE_STATUS");
    assert.equal(data(await req("GET", at, player.token)).objects.length, 1);
    assert.equal(data(await req("DELETE", at, gm.token)).reset, true);
  },
);

test("线索板：同时到达的批次依次编号，一个不少", { timeout: 120000 }, async (t) => {
  const { req, data, account } = await serve(t, { installed: [diceChat] });
  const gm = await account("cb-race-gm", "gm");
  const players = [await account("cb-race-a"), await account("cb-race-b")];
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "同时画" }),
    201,
  );
  for (const p of players) data(await req("POST", "/tables/" + table.id + "/join", p.token, {}));
  const at = "/tables/" + table.id + "/board";
  const batches = Array.from({ length: 16 }, (_, i) => [
    put(stroke(i * 10, 0)),
    put(rect(i * 10, 200)),
  ]);
  const results = await Promise.all(
    batches.map((ops, i) =>
      req("POST", at + "/ops", [gm, ...players][i % 3].token, { ops }).then((r) => data(r)),
    ),
  );
  assert.deepEqual(
    results.map((r) => r.seq).sort((x, y) => x - y),
    Array.from({ length: 16 }, (_, i) => i + 1),
  );
  const board = data(await req("GET", at, gm.token));
  assert.equal(board.seq, 16);
  assert.equal(board.objects.length, 32);
  // Catching up from any number gives exactly what came after it.
  const later = data(await req("GET", at + "?since=10", gm.token));
  assert.equal(later.objects.length, 12);
});

test("线索板：只新增的并发投递只有一次生效，重试不覆盖手改", { timeout: 120000 }, async (t) => {
  const { req, data, account } = await serve(t, { installed: [diceChat] });
  const gm = await account("cb-once-gm", "gm");
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "只发一次" }),
    201,
  );
  const at = `/tables/${table.id}/board`;
  const send = async (...ops: unknown[]) => data(await req("POST", at + "/ops", gm.token, { ops }));
  const note = card(0, 0, "证词");
  const once = { op: "put", onlyIfAbsent: true, object: note };
  const rival = { ...once, object: { ...note, title: "另一份证词" } };
  const results = await Promise.all([send(once), send(rival)]);
  const [winner, skipped] = results.sort((a, b) => a.rejected.length - b.rejected.length);
  assert.deepEqual(winner.rejected, []);
  assert.equal(winner.seq, 1);
  assert.equal(winner.objects.length, 1);
  assert.equal(winner.objects[0].id, note.id);
  assert.equal(skipped.seq, 1);
  assert.deepEqual(skipped.objects, []);
  assert.deepEqual(skipped.deleted, []);
  assert.equal(skipped.rejected.length, 1);
  assert.equal(skipped.rejected[0].index, 0);
  assert.equal(skipped.rejected[0].id, note.id);
  assert.equal(skipped.rejected[0].code, "BOARD_OBJECT_EXISTS");
  assert.deepEqual(data(await req("GET", at, gm.token)).objects, winner.objects);

  const edited = await send({ op: "patch", id: note.id, set: { x: 120, body: "改过的笔记" } });
  assert.equal(edited.objects[0].body, "改过的笔记");
  const retried = await send(once);
  assert.equal(retried.seq, 2);
  assert.equal(retried.rejected[0].code, "BOARD_OBJECT_EXISTS");
  assert.deepEqual(retried.objects, []);
  assert.deepEqual(data(await req("GET", at, gm.token)).objects, edited.objects);

  // The condition also sees earlier operations in the same batch. Plain put still replaces.
  const other = card();
  const mixed = await send(put(other), { ...once, object: other }, put(note));
  assert.equal(mixed.seq, 3);
  assert.equal(mixed.rejected.length, 1);
  assert.equal(mixed.rejected[0].index, 1);
  assert.equal(mixed.rejected[0].code, "BOARD_OBJECT_EXISTS");
  assert.equal(mixed.objects[1].id, note.id);
  assert.equal(mixed.objects[1].body, note.body);
});

test("线索板：只新增不复活已删或清空的卡，清空不留可见对象", { timeout: 120000 }, async (t) => {
  const { req, data, account } = await serve(t, { installed: [diceChat] });
  const gm = await account("cb-clear-gm", "gm");
  const player = await account("cb-clear-player");
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "清空后重试" }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/join`, player.token, {}));
  const at = `/tables/${table.id}/board`;
  const send = async (...ops: unknown[]) => data(await req("POST", at + "/ops", gm.token, { ops }));
  const a = card();
  const b = card(300, 0);
  const first = { op: "put", onlyIfAbsent: true, object: a };
  const second = { op: "put", onlyIfAbsent: true, object: b };
  const undo = { op: "restore", object: a };
  assert.deepEqual((await send(first, second)).rejected, []);
  const removed = await send({ op: "delete", id: a.id }, first);
  assert.deepEqual(removed.deleted, [a.id]);
  assert.equal(removed.rejected[0].index, 1);
  assert.equal(removed.rejected[0].code, "BOARD_OBJECT_NOT_FOUND");
  const retry = await send(first, put(a));
  assert.equal(retry.seq, removed.seq);
  assert.deepEqual(retry.objects, []);
  assert.deepEqual(
    retry.rejected.map((r: { code: string }) => r.code),
    ["BOARD_OBJECT_NOT_FOUND", "BOARD_OBJECT_NOT_FOUND"],
  );
  // Restore, patch and an ordinary replacement do not forget a successful delivery.
  const changed = await send(undo, { op: "patch", id: a.id, set: { x: -100 } }, put(b));
  assert.deepEqual(changed.rejected, []);
  assert.equal(changed.objects[0].x, -100);
  assert.deepEqual((await send({ op: "delete", id: b.id })).deleted, [b.id]);
  const clear = data(await req("DELETE", at, gm.token));
  const after = await send(first, second, undo);
  assert.equal(after.seq, clear.seq);
  assert.deepEqual(after.objects, []);
  assert.deepEqual(after.deleted, []);
  assert.deepEqual(
    after.rejected.map((r: { code: string }) => r.code),
    ["BOARD_OBJECT_NOT_FOUND", "BOARD_OBJECT_NOT_FOUND", "BOARD_OBJECT_NOT_FOUND"],
  );
  assert.deepEqual(data(await req("GET", at, player.token)), clear);
  assert.deepEqual(data(await req("GET", at + `?since=${changed.seq}`, player.token)), clear);
  assert.deepEqual(data(await req("GET", at + `?since=${clear.seq}`, player.token)), {
    ...clear,
    reset: false,
  });
  // Clear is still a fresh start for v1 put, even for a different author and kind.
  const fresh = data(
    await req("POST", at + "/ops", player.token, { ops: [put({ ...rect(), id: a.id })] }),
  );
  assert.deepEqual(fresh.rejected, []);
  assert.equal(fresh.objects[0].createdBy, player.user.id);
  assert.equal(fresh.objects[0].kind, "rect");
  assert.equal((await send(first)).rejected[0].code, "BOARD_OBJECT_EXISTS");
  data(await req("DELETE", at, gm.token));
  assert.equal((await send(first)).rejected[0].code, "BOARD_OBJECT_NOT_FOUND");
});

test("线索板：橡皮擦掉对象的一部分，撤销时恢复删掉的对象", { timeout: 120000 }, async (t) => {
  const { req, data, account } = await serve(t, { installed: [diceChat] });
  const gm = await account("cb-erase-gm", "gm");
  const player = await account("cb-erase-player");
  const other = await account("cb-erase-other");
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "橡皮" }),
    201,
  );
  for (const p of [player, other])
    data(await req("POST", "/tables/" + table.id + "/join", p.token, {}));
  const at = "/tables/" + table.id + "/board";
  const ops = async (who: { token: string }, list: unknown[]) =>
    data(await req("POST", at + "/ops", who.token, { ops: list }));

  const line = stroke(0, 0);
  const box = rect(100, 100);
  const note = card(-300, -300);
  await ops(player, [put(line), put(box), put(note)]);
  const path = { w: 12, p: [5, 0, 15, 6] };

  // Rubbing out adds the eraser's path to the object; it moves with it.
  const erased = await ops(player, [{ op: "erase", id: line.id, paths: [path] }]);
  assert.deepEqual(erased.rejected, []);
  assert.deepEqual(erased.objects[0].erase, [path]);
  const moved = await ops(player, [{ op: "patch", id: line.id, set: { x: 40, y: 40 } }]);
  assert.deepEqual(moved.objects[0].erase, [path]);
  // Others' objects, cards and too many paths are refused; hosts may rub out anything.
  const refused = await ops(other, [
    { op: "erase", id: box.id, paths: [path] },
    { op: "erase", id: randomUUID(), paths: [path] },
  ]);
  assert.deepEqual(
    refused.rejected.map((r: any) => r.code),
    ["BOARD_NOT_OWNER", "BOARD_OBJECT_NOT_FOUND"],
  );
  const kinds = await ops(gm, [
    { op: "erase", id: note.id, paths: [path] },
    { op: "erase", id: box.id, paths: [path, path] },
  ]);
  assert.deepEqual(
    kinds.rejected.map((r: any) => r.code),
    ["BOARD_KIND"],
  );
  assert.equal(kinds.objects[0].erase.length, 2);
  const many = Array.from({ length: 64 }, () => path);
  const full = await ops(player, [{ op: "erase", id: line.id, paths: many }]);
  assert.deepEqual(
    full.rejected.map((r: any) => r.code),
    ["BOARD_ERASE_LIMIT"],
  );
  // Undo sets the paths back; none at all shows the object whole again.
  const whole = await ops(player, [{ op: "patch", id: line.id, set: { erase: [] } }]);
  assert.equal(whole.objects[0].erase, undefined);
  assert.equal(
    (
      await req("POST", at + "/ops", player.token, {
        ops: [{ op: "patch", id: note.id, set: { erase: [] } }],
      })
    ).json().data.rejected[0].code,
    "BOARD_INVALID",
  );

  // A removed object comes back as it was, by its owner or a host only; restore adds nothing new.
  await ops(player, [{ op: "delete", id: line.id }]);
  const strangers = await ops(other, [{ op: "restore", object: { ...line, x: 40, y: 40 } }]);
  assert.deepEqual(
    strangers.rejected.map((r: any) => r.code),
    ["BOARD_NOT_OWNER"],
  );
  const back = await ops(player, [
    { op: "restore", object: { ...line, x: 40, y: 40, erase: [path] } },
    { op: "restore", object: stroke(5, 5) },
  ]);
  assert.deepEqual(
    back.rejected.map((r: any) => [r.index, r.code]),
    [[1, "BOARD_OBJECT_NOT_FOUND"]],
  );
  assert.equal(back.objects[0].createdBy, player.user.id);
  assert.deepEqual(back.objects[0].erase, [path]);
  // Put does not bring back what was removed.
  await ops(gm, [{ op: "delete", id: box.id }]);
  assert.deepEqual(
    (await ops(gm, [put(box)])).rejected.map((r: any) => r.code),
    ["BOARD_OBJECT_NOT_FOUND"],
  );
  const restored = await ops(gm, [{ op: "restore", object: box }]);
  assert.equal(restored.objects[0].createdBy, player.user.id);
  const board = data(await req("GET", at, player.token));
  assert.deepEqual(board.objects.map((o: any) => o.id).sort(), [line.id, box.id, note.id].sort());

  // Coordinates in tenths may sum a hair past the edge; that is still inside.
  const edge = await ops(player, [put(rect(900.1, 0, 99.9, 10)), put(rect(10.05, 20, 989.95, 10))]);
  assert.deepEqual(edge.rejected, []);
});

test("线索板：对象数有上限", { timeout: 120000 }, async (t) => {
  const { req, data, account, db } = await serve(t, { installed: [diceChat] });
  const gm = await account("cb-full-gm", "gm");
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "满了" }),
    201,
  );
  const at = "/tables/" + table.id + "/board";
  data(await req("POST", at + "/ops", gm.token, { ops: [put(stroke())] }));
  const now = new Date();
  await db.collection("tableBoardObjects").insertMany(
    Array.from({ length: 2999 }, () => {
      const id = randomUUID();
      return {
        _id: `${table.id}/${id}` as any,
        tableId: table.id,
        id,
        kind: "stroke",
        data: { x: 0, y: 0, points: [0, 0, 0.5], pressure: false, color: "#1f2937", width: 2 },
        deleted: false,
        createdBy: gm.user.id,
        createdAt: now,
        updatedBy: gm.user.id,
        updatedAt: now,
        seq: 1,
      };
    }),
  );
  const full = data(await req("POST", at + "/ops", gm.token, { ops: [put(stroke())] }));
  assert.equal(full.rejected[0].code, "BOARD_FULL");
  // Changing what is there is still fine.
  const board = data(await req("GET", at, gm.token));
  const first = board.objects[0];
  assert.deepEqual(
    data(
      await req("POST", at + "/ops", gm.token, {
        ops: [{ op: "patch", id: first.id, set: { color: "#dc2626" } }],
      }),
    ).rejected,
    [],
  );
});

test("线索板：未声明组件的自管桌默认关闭", { timeout: 120000 }, async (t) => {
  type Own = { hostId: string; status: "active" | "ended" };
  const own = new Map<string, Own>();
  const ownTables = defineModule({
    id: "own-tables",
    name: "自带桌的模块",
    version: "0.1.0",
    sdk: sdkVersion,
    routePrefixes: ["/own-tables"],
    capabilities: [],
    tables: { openHosting: false },
    dice: { freeRolls: false },
    async register(ctx: ModuleContext) {
      ctx.tables.registerModule({
        async load(id) {
          const table = own.get(id);
          return table
            ? {
                id,
                module: "own-tables",
                kind: "board",
                title: "自带的桌",
                status: table.status,
                hostIds: [table.hostId],
                participantIds: [],
                createdBy: table.hostId,
                createdAt: new Date(0),
              }
            : null;
        },
        transferHost: async () => "missing",
      });
      return {};
    },
  });
  const { req, fails, account } = await serve(t, { installed: [ownTables] });
  const gm = await account("cb-own-gm", "gm");
  const id = randomUUID();
  own.set(id, { hostId: gm.user.id, status: "active" });
  fails(await req("GET", `/tables/${id}/board`, gm.token), 404, "TABLE_BOARD_UNSUPPORTED");
  fails(
    await req("POST", `/tables/${id}/board/ops`, gm.token, { ops: [put(stroke())] }),
    404,
    "TABLE_BOARD_UNSUPPORTED",
  );
});

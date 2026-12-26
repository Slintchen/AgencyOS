import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { action, confidential, handbook } from "./coc7-handbook.fixture.js";

test("CoC7 F2：预览不推进或发言；两版三桌隔离，同版双窗口只能推进一次", async (t) => {
  const { req, send, kp, alice, bob, gm, plot, a, r1, otherTables } = await handbook(t);
  const { opening, dock, pier, tower, bay } = plot;
  const toTower = { version: 0, chapterId: tower.id };
  for (const who of [alice, bob, gm])
    assert.equal((await req("GET", a.progress, who, undefined, 403)).code, "STUDIO_ACCESS");
  await req("PATCH", a.progress, kp, toTower, 409);
  await a.start();
  assert.deepEqual(await req("GET", a.progress, alice), opening);
  await req("PATCH", a.progress, kp, toTower);
  const { b, c, r2 } = await otherTables();
  const lighthouse = {
    version: 1,
    chapter: { id: tower.id, title: tower.title, text: tower.text },
  };
  for (const [table, release, visible] of [
    [a, r1, lighthouse],
    [b, r2, dock],
    [c, r1, opening],
  ] as const) {
    assert.deepEqual(await req("GET", table.progress, kp), { ...visible, release });
    for (const who of [alice, bob])
      assert.deepEqual(await req("GET", table.progress, who), visible);
    await req("GET", table.progress, gm, undefined, 403);
  }
  for (const who of [alice, bob, gm])
    assert.equal((await req("PATCH", b.progress, who, toTower, 403)).code, "STUDIO_ACCESS");

  // Preview uses the keeper's existing release, not a speculative advance and rollback.
  const effects = async () => ({
    messages: (await req("GET", b.path + "/messages", bob)).items,
    board: await req("GET", b.board, bob),
    npcs: await req("GET", b.path + "/npcs", kp),
    resources: await req("GET", b.resources, kp),
  });
  const before = await effects();
  const window1 = await req("GET", b.progress, kp);
  const window2 = await req("GET", b.progress, kp);
  assert.deepEqual(window1.release.chapters[0].blocks, pier.blocks);
  assert.equal(window2.release.chapters[1].hostNotes, "私稿灯塔");
  assert.deepEqual(await req("GET", b.progress, bob), dock);
  assert.deepEqual(await effects(), before);

  const pending = [window1, window2].map((view, index) => {
    const branch = view.release.chapters[0].blocks[4 + index];
    return send("PATCH", b.progress, kp, { version: view.version, chapterId: branch.target });
  });
  const responses = await Promise.all(pending);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const winner = responses[0].ok ? tower : bay;
  const visible = {
    version: 1,
    chapter: { id: winner.id, title: winner.title, text: winner.text },
  };
  for (const response of responses) {
    const body = await response.text();
    if (response.ok) assert.deepEqual(JSON.parse(body).data, { ...visible, release: r2 });
    else {
      assert.equal(JSON.parse(body).error.code, "STUDIO_PROGRESS");
      assert.doesNotMatch(body, /私稿|密刻|灯塔来信|海湾/);
    }
  }
  assert.deepEqual(await req("GET", b.progress, alice), visible);
  assert.deepEqual(await effects(), before);
  await req("PATCH", b.progress, kp, { version: 1, chapterId: pier.id });
  assert.deepEqual(await req("GET", b.progress, bob), { ...dock, version: 2 });
  assert.deepEqual(await req("GET", a.progress, bob), lighthouse);
  assert.deepEqual(await req("GET", c.progress, bob), opening);
});

test("CoC7 F2：旧版正文和新版分支只朗读当前公开文字，丢回执与双发不重复", async (t) => {
  const { req, send, denied, kp, alice, bob, gm, plot, a, otherTables } = await handbook(t);
  await a.start();
  const { b, c } = await otherTables();
  const read = action();
  for (const extra of [
    { confirm: false },
    { content: "伪造旁白" },
    { chapterId: plot.tower.id },
    { sceneId: randomUUID() },
  ])
    await denied(a.narrate, kp, { ...read, ...extra }, 400, "VALIDATION_ERROR");
  // Lose the successful reply. A later client recovers the ID without adding another line.
  const lost = await send("POST", a.narrate, kp, read);
  assert.equal(lost.status, 200);
  await lost.body?.cancel();
  const first = await req("POST", a.narrate, kp, read);
  const repeat = () => req("POST", b.narrate, kp, read);
  const [second, duplicate] = await Promise.all([repeat(), repeat()]);
  assert.deepEqual(second, duplicate);
  assert.notEqual(first.messageId, second.messageId);
  for (const [table, line, receipt] of [
    [a, plot.opening, first],
    [b, plot.dock, second],
  ] as const) {
    for (const who of [alice, bob, gm]) {
      const messages = await req("GET", table.path + "/messages", who);
      const lines = messages.items.filter((m: { kind: string }) => m.kind === "text");
      assert.equal(lines.length, 1);
      const [msg] = lines;
      assert.deepEqual(receipt, { messageId: msg.id });
      assert.equal(msg.content, line.chapter.text);
      assert.equal(msg.presentation, "narration");
      assert.equal(msg.authorRole, "gm");
      assert.equal(msg.visibility, "table");
      assert.doesNotMatch(JSON.stringify(msg), /私稿|密刻|巡更表|resourceId|chapterId|operationId/);
    }
    assert.deepEqual(await req("GET", table.progress, alice), line);
    assert.deepEqual(await req("GET", table.resources, alice), { clues: [] });
  }
  assert.doesNotMatch(
    JSON.stringify(await req("GET", c.path + "/messages", bob)),
    /铁门紧闭|浓雾笼罩/,
  );
  const prior = await req("GET", b.path + "/messages", alice);
  for (const [version, chapter] of [plot.silent, plot.long].entries()) {
    await req("PATCH", b.progress, kp, { version, chapterId: chapter.id });
    await denied(b.narrate, kp, action(version + 1), 409, "COC_STUDIO_NARRATION");
  }
  assert.deepEqual(await req("GET", b.path + "/messages", alice), prior);
  await denied(
    a.clues,
    kp,
    { ...read, resourceId: plot.key.id, audience: "table" },
    409,
    "COC_OPERATION_CONFLICT",
  );
  await req("PATCH", a.progress, kp, { version: 0, chapterId: plot.tower.id });
  assert.deepEqual(await req("POST", a.narrate, kp, read), first);
  await denied(a.narrate, kp, action(), 409, "STUDIO_PROGRESS");
  await req("POST", a.narrate, kp, action(1));
  const chat = await req("GET", a.path + "/messages", alice);
  assert.deepEqual(
    chat.items
      .filter((m: { kind: string }) => m.kind === "text")
      .map((m: { content: string }) => m.content),
    [plot.cell.text, plot.tower.text],
  );
});

test("CoC7 F2：绑定复用受伤 NPC，不重置、不挪用异桌卡、不复制私稿", async (t) => {
  const { req, denied, kp, alice, gm, plot, a, otherTables } = await handbook(t);
  const { guard, ferryman, tower } = plot;
  await a.start();
  const { c } = await otherTables();
  const path = a.path + "/npcs";
  const actor = await req("POST", path, kp, { name: "巡夜人", hp: 12, hpMax: 12 }, 201);
  const link = { ...action(), resourceId: guard.id, mode: "link", npcId: actor.id };
  const create = { ...action(), resourceId: guard.id, mode: "create", name: "临时看守" };
  await denied(c.npcs, kp, link, 404, "COC_NPC");
  await denied(a.npcs, kp, { ...create, resourceId: ferryman.id }, 404, "STUDIO_NOT_FOUND");
  await denied(a.npcs, kp, { ...create, resourceId: plot.key.id }, 404, "STUDIO_NOT_FOUND");
  await denied(a.npcs, kp, { ...create, notes: "多余字段" }, 400, "VALIDATION_ERROR");
  assert.deepEqual(await req("POST", a.npcs, kp, link), { npcId: actor.id });
  assert.deepEqual(await req("GET", path, kp), [actor]);
  const wounded = await req("PATCH", `${path}/${actor.id}`, kp, { ...actor, hp: 3, armor: "皮衣" });
  await req("PATCH", a.progress, kp, { version: 0, chapterId: tower.id });
  await denied(a.npcs, kp, create, 409, "STUDIO_PROGRESS");
  const reuse = { ...create, version: 1 };
  for (const body of [link, reuse, { ...link, ...action(1) }])
    assert.deepEqual(await req("POST", a.npcs, kp, body), { npcId: actor.id });
  assert.deepEqual(await req("GET", path, kp), [wounded]);
  assert.deepEqual(await req("GET", a.resources, kp), {
    clues: [],
    npcs: [{ resourceId: guard.id, npcId: actor.id }],
  });
  assert.deepEqual(await req("GET", a.resources, alice), { clues: [] });
  const boat = {
    ...action(1),
    resourceId: ferryman.id,
    mode: "create",
    name: "摆渡人",
    description: "黑色斗篷",
  };
  const result = await req("POST", a.npcs, kp, boat);
  assert.deepEqual(await req("POST", a.npcs, kp, boat), result);
  await denied(
    a.npcs,
    kp,
    { ...link, ...action(1), npcId: result.npcId },
    409,
    "COC_STUDIO_NPC_BOUND",
  );
  const roster = await req("GET", path, gm);
  assert.equal(roster.length, 2);
  const row = roster.find((n: { id: string }) => n.id === result.npcId);
  assert.equal(row.name, "摆渡人");
  assert.equal(row.description, "黑色斗篷");
  assert.doesNotMatch(JSON.stringify(roster), /私稿|resourceId|watch\.\$1|_studio/);
  // Same release, same resource, same operation ID. Nothing about the binding is shared.
  const copy = await req("POST", c.npcs, kp, create);
  assert.notEqual(copy.npcId, actor.id);
  const others = await req("GET", c.path + "/npcs", gm);
  assert.equal(others.length, 1);
  assert.equal(others[0].id, copy.npcId);
  assert.equal(others[0].name, "临时看守");
  assert.equal(others[0].description, "");
  assert.equal(others[0].hp, undefined);
  assert.deepEqual(await req("GET", path, kp), roster);
});

test("CoC7 F2：私发与全桌均保留原席位快照；明示上板不夹带其他线索", async (t) => {
  const { req, denied, kp, alice, bob, gm, plot, a, observe, assertNoCopies, changeSeat } =
    await handbook(t);
  const { key, letter, bag, telegram } = plot;
  await a.start();
  const [checkBob, checkGm] = await Promise.all([observe(bob), observe(gm)]);
  const board = await req("GET", a.board, gm);
  const read = (as: typeof kp) => req("GET", a.resources, as);
  const toAlice = {
    ...action(),
    resourceId: key.id,
    audience: "private",
    recipientIds: [alice.user.id],
  };
  const toBob = {
    ...action(),
    resourceId: letter.id,
    audience: "private",
    recipientIds: [bob.user.id],
  };
  const both = {
    ...action(),
    resourceId: bag.id,
    audience: "private",
    recipientIds: [bob.user.id, alice.user.id],
  };
  const all = { ...action(), resourceId: telegram.id, audience: "table" };
  await denied(a.resources, gm, undefined, 403, "STUDIO_ACCESS");
  for (const invalid of [gm, kp])
    await denied(
      a.clues,
      kp,
      { ...toAlice, recipientIds: [alice.user.id, invalid.user.id] },
      400,
      "COC_STUDIO_RECIPIENTS",
    );
  for (const invalid of [
    { ...toAlice, recipientIds: [] },
    { ...toAlice, recipientIds: [alice.user.id, alice.user.id] },
    { ...toAlice, recipientIds: undefined },
    { ...all, recipientIds: [alice.user.id] },
    { ...all, detail: "试图替换正文" },
  ])
    await denied(a.clues, kp, invalid, 400, "VALIDATION_ERROR");
  await denied(a.clues, kp, { ...all, resourceId: plot.guard.id }, 404, "STUDIO_NOT_FOUND");
  assert.deepEqual((await read(kp)).clues, []);
  const { clueId: keyId } = await req("POST", a.clues, kp, toAlice);
  assert.deepEqual(await read(bob), { clues: [] });
  assert.deepEqual(await req("POST", a.clues, kp, toAlice), { clueId: keyId });
  await Promise.all([checkBob(true), checkGm(true), req("POST", a.narrate, kp, action())]);
  await denied(
    a.clues,
    kp,
    { ...toAlice, recipientIds: [bob.user.id] },
    409,
    "COC_OPERATION_CONFLICT",
  );
  const { clueId: letterId } = await req("POST", a.clues, kp, toBob);
  const { clueId: bagId } = await req("POST", a.clues, kp, both);
  assert.deepEqual(
    await req("POST", a.clues, kp, { ...both, recipientIds: [alice.user.id, bob.user.id] }),
    { clueId: bagId },
  );
  const { clueId: wireId } = await req("POST", a.clues, kp, all);
  const host = await read(kp);
  assert.equal(host.clues.length, 4);
  const publicClue = (id: string, source: typeof key, recipients?: string[]) => {
    const entry = host.clues.find((v: { id: string }) => v.id === id);
    const { name, detail } = source;
    const audience = recipients ? "private" : "table";
    const createdAt = new Date(entry.createdAt).toISOString();
    const projected = { id, name, detail, audience, createdAt };
    assert.equal(entry.resourceId, source.id);
    assert.deepEqual(entry.recipientIds?.slice().sort(), recipients?.slice().sort());
    return projected;
  };
  const first = publicClue(keyId, key, toAlice.recipientIds);
  const second = publicClue(letterId, letter, toBob.recipientIds);
  const shared = publicClue(bagId, bag, both.recipientIds);
  const broadcast = publicClue(wireId, telegram);
  const byId = (x: { id: string }, y: { id: string }) => x.id.localeCompare(y.id);
  const expectClues = async (as: typeof kp, ...clues: (typeof first)[]) => {
    const view = await read(as);
    view.clues.sort(byId);
    assert.deepEqual(view, { clues: clues.sort(byId) });
  };
  await expectClues(alice, first, shared, broadcast);
  await expectClues(bob, second, shared, broadcast);
  assert.deepEqual(await req("GET", a.board, alice), board);
  assert.deepEqual(await req("GET", a.progress, bob), plot.opening);
  for (const who of [kp, alice, bob, gm]) await assertNoCopies(who);

  // A separate, explicit board write makes the public card visible even to observers.
  const object = {
    id: wireId,
    kind: "card",
    x: 0,
    y: 0,
    w: 260,
    h: 180,
    title: broadcast.name,
    body: broadcast.detail,
    color: "#fef3c7",
  };
  const posted = await req("POST", a.board + "/ops", kp, {
    ops: [{ op: "put", onlyIfAbsent: true, object }],
  });
  assert.deepEqual(posted.rejected, []);
  const table = await req("GET", a.board, gm);
  assert.equal(table.objects.length, 1);
  assert.equal(table.objects[0].id, wireId);
  assert.equal(table.objects[0].body, telegram.detail);
  assert.doesNotMatch(JSON.stringify(table), /密刻|铜钥匙|蜡封信|证物袋|recipientIds|resourceId/);
  await req("PATCH", a.progress, kp, { version: 0, chapterId: plot.tower.id });
  await Promise.all([checkBob(), checkGm(), req("POST", a.narrate, kp, action(1))]);
  await denied(a.clues, kp, { ...toAlice, ...action(1) }, 404, "STUDIO_NOT_FOUND");
  await expectClues(alice, first, shared, broadcast);
  await changeSeat(alice, randomUUID());
  await expectClues(alice);
  await changeSeat(alice);
  await denied(a.resources, alice, undefined, 403, "STUDIO_ACCESS");
  await denied(a.progress, alice, undefined, 403, "STUDIO_ACCESS");
  await expectClues(bob, second, shared, broadcast);
  await req("PATCH", a.progress, kp, { version: 1, chapterId: plot.cell.id });
  await denied(a.clues, kp, { ...both, ...action(2) }, 400, "COC_STUDIO_RECIPIENTS");
  assert.deepEqual(await read(kp), host);
});

test("CoC7 F2：开场后仅现任 KP 可写；交接保留发放，封存后只能读原回执", async (t) => {
  // An open-hosting table has not consumed a grant; a new keeper can take it over.
  const { req, denied, login, kp, alice, bob, gm, plot, a, assertNoCopies } = await handbook(
    t,
    true,
  );
  const successor = await login("接任守密人");
  const actions = [
    [a.narrate, action()],
    [
      a.clues,
      { ...action(), resourceId: plot.key.id, audience: "private", recipientIds: [alice.user.id] },
    ],
    [a.npcs, { ...action(), resourceId: plot.guard.id, mode: "create", name: "夜班看守" }],
  ] as const;
  const blocked = async (who: typeof kp, status: number, code: string) => {
    for (const [path, body] of actions) await denied(path, who, body, status, code);
  };
  const unbound = await req("POST", "/coc7/scenarios", gm, { title: "即兴桌", capacity: 1 }, 201);
  await denied(
    `/coc7/scenarios/${unbound.id}/studio/resources`,
    gm,
    undefined,
    404,
    "STUDIO_NOT_FOUND",
  );
  await denied(a.resources, alice, undefined, 403, "STUDIO_ACCESS");
  await blocked(kp, 409, "COC_ROOM_CLOSED");
  await a.start();
  for (const who of [alice, bob, gm]) await blocked(who, 403, "STUDIO_ACCESS");
  const [, [clues, key]] = actions;
  const receipt = await req("POST", clues, kp, key);
  const prior = await req("GET", a.resources, kp);
  assert.equal(prior.clues.length, 1);
  assert.equal(prior.clues[0].id, receipt.clueId);
  assert.equal(prior.clues[0].detail, plot.key.detail);
  await req(
    "POST",
    "/grants",
    gm,
    { module: "coc7", userId: successor.user.id, tableId: a.id },
    201,
  );
  await denied(a.resources, kp, undefined, 403, "STUDIO_ACCESS");
  await blocked(kp, 403, "STUDIO_ACCESS");
  assert.deepEqual(await req("GET", a.resources, successor), prior);
  await denied(clues, successor, key, 409, "COC_OPERATION_CONFLICT");
  const completed = [];
  for (const [path, body] of actions) {
    const input = { ...body, ...action() };
    const result = await req("POST", path, successor, input);
    completed.push({ path, input, result });
  }
  const close = await req("POST", a.path + "/end", successor);
  assert.equal(close.status, "completed");
  const snapshot = await req("GET", a.resources, successor);
  assert.equal(snapshot.clues.length, 2);
  assert.equal(snapshot.npcs.length, 1);
  const messages = await req("GET", a.path + "/messages", alice);
  for (const { path, input, result } of completed) {
    await denied(path, successor, { ...input, ...action() }, 409, "COC_ROOM_CLOSED");
    assert.deepEqual(await req("POST", path, successor, input), result);
  }
  assert.deepEqual(await req("GET", a.resources, successor), snapshot);
  assert.deepEqual(await req("GET", a.path + "/messages", alice), messages);
  assert.equal((await req("GET", a.path + "/npcs", successor)).length, 1);
  assert.equal((await req("GET", a.resources, alice)).clues.length, 2);
  assert.deepEqual(await req("GET", a.resources, bob), { clues: [] });
  for (const who of [gm, kp]) await denied(a.resources, who, undefined, 403, "STUDIO_ACCESS");
  const recapClues = snapshot.clues.map(({ createdAt }: { createdAt: string }) => ({
    name: plot.key.name,
    detail: plot.key.detail,
    audience: "private",
    createdAt,
  }));
  for (const who of [successor, alice]) await assertNoCopies(who, successor, recapClues);
  await assertNoCopies(bob, successor);
  await denied(a.path, gm, undefined, 404, "COC_SCENARIO");
  await denied(a.board, gm, undefined, 403, "TABLE_READ_FORBIDDEN");
  for (const suffix of ["/room", "/messages", "/export", "/archive"])
    await denied(a.path + suffix, gm, undefined, 403, "COC_ROOM");
  for (const path of ["/coc7/scenarios", "/coc7/scenarios/page", "/offline/snapshot?module=coc7"]) {
    const view = JSON.stringify(await req("GET", path, gm));
    assert.ok(!view.includes(a.id), path);
    assert.doesNotMatch(view, confidential, path);
  }
});

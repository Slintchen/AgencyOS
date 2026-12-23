import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import diceChat from "../../../examples/modules/dice-chat/index.js";
import { draft } from "../../web/src/platform/studio-lab/local.js";
import { releaseContent } from "../../web/src/platform/studio-lab/resources.js";
import { buildApp } from "../src/app.js";

// Exercise the actual authoring payload, not a second hand-written copy of the scene.
test(
  "STU-02 → EVT-03: one private release, two tables, two witnesses and a bystander",
  { timeout: 90000 },
  async (t) => {
    const dbName = "triangle_studio_live_" + randomUUID().replaceAll("-", "");
    const { app, db } = await buildApp({
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName,
      logger: false,
      installed: [diceChat],
    });
    t.after(async () => {
      try {
        assert.equal(db.databaseName, dbName);
        await db.dropDatabase();
      } finally {
        await app.close();
      }
    });
    const request = async (
      method: "GET" | "POST" | "PUT" | "PATCH",
      path: string,
      token: string,
      payload?: object,
      status = 200,
    ) => {
      const r = await app.inject({
        method,
        url: "/api/v1" + path,
        headers: token ? { authorization: "Bearer " + token } : {},
        ...(payload ? { payload } : {}),
      });
      assert.equal(r.statusCode, status, `${method} ${path}: ${r.body.slice(0, 500)}`);
      return status >= 400 ? r.json().error : r.json().data;
    };
    const register = (displayName: string) =>
      request(
        "POST",
        "/auth/register",
        "",
        {
          displayName,
          email: randomUUID() + "@studio.test",
          password: "studio-live-test-pass",
        },
        201,
      );
    const { token: host } = await register("主持");
    const players = [await register("甲"), await register("乙"), await register("丙")];
    const [hero, ally, outside] = players.map((player) => player.token);
    const manuscript = releaseContent(draft(true));
    const base = "/scenario-studio";
    const saved = await request("POST", base, host, { ...manuscript, module: "dice-chat" }, 201);
    const release = await request("POST", `${base}/${saved.id}/releases`, host, { revision: 1 });
    // A later edit must not replace the bound map, its slots, or its script.
    await request("PUT", `${base}/${saved.id}`, host, {
      ...manuscript,
      revision: 1,
      library: manuscript.library.map(({ id, name, detail, kind }) => ({ id, name, detail, kind })),
    });
    const guards = new Set<string>();
    for (const skip of [false, true]) {
      const table = await request(
        "POST",
        "/tables",
        host,
        { title: skip ? "跳过" : "演出", module: "dice-chat", scenarioReleaseId: release.id },
        201,
      );
      const path = `/tables/${table.id}`;
      for (const player of players) await request("POST", path + "/join", player.token, {});
      const map = path + "/tactical";
      const events = map + "-events";
      const setup = map + "-setup";
      const get = (url: string, token = host) => request("GET", url, token);
      const action = async (action: object) =>
        request("POST", map, host, { action, version: (await get(map)).version });
      const initial = await get(map);
      const [a, b, c] = players.map(
        (player) =>
          initial.cards.find((card: { owner: string }) => card.owner === player.user.id).id,
      );
      const body = {
        resourceId: "cell",
        version: 0,
        revision: 0,
        bindings: [
          { slotId: "hero", cardId: a },
          { slotId: "ally", cardId: b },
        ],
      };
      await request("PUT", setup, hero, body, 403);
      await request("PUT", setup, host, { ...body, resourceId: "inn" }, 404);
      await request("PUT", setup, host, { ...body, bindings: body.bindings.slice(1) }, 409);
      assert.equal((await get(map)).version, 0);
      assert.equal((await get(events)).revision, 0);
      const installed = await request("PUT", setup, host, body);
      assert.equal(installed.version, 1);
      assert.equal((await get(events)).revision, 1);
      await request("PUT", setup, host, body, 409);
      await request("PUT", setup, host, { ...body, version: 1 }, 409);
      assert.deepEqual((await get(map, hero)).scenes, []);
      const guard = installed.scenes.find((s: { id: string }) => s.id === "cell").pawns[0];
      assert.equal(guard.hidden, true);
      assert.notEqual(guard.id, "guard");
      guards.add(guard.id);
      if (skip) {
        // A vacancy between setup and start must be recoverable while still recruiting.
        await request("POST", path + "/leave", ally, {});
        const stale = await request("POST", path + "/start", host, {}, 409);
        assert.equal(stale.code, "TACTICAL_EVENT_REFERENCE");
        assert.match(stale.message, /重新发布/);
        await request("POST", path + "/join", ally, {});
      }
      await request(
        "POST",
        map,
        host,
        {
          version: 1,
          action: { op: "settings", settings: { ...installed.settings, turn: "free" } },
        },
        409,
      );
      await action({ op: "deploy", id: c, scene: "corridor", x: 8, y: 4 });
      await request("POST", path + "/start", host, {});
      await request("PUT", setup, host, body, 403);
      const round = await action({ op: "round" });
      assert.equal(round.round, 1);
      await request(
        "POST",
        map,
        host,
        {
          version: round.version,
          action: { op: "manage", id: guard.id, remove: true },
        },
        409,
      );
      // A bystander visiting first must neither down the pair nor consume their event.
      await action({ op: "deploy", id: c, scene: "cell", x: 3, y: 4 });
      assert.deepEqual((await get(events)).runs, []);
      await action({ op: "deploy", id: c, scene: "corridor", x: 8, y: 4 });
      const trigger = () =>
        request("POST", events + "/enter-cell/trigger", host, {
          revision: 1,
          triggerId: "send-to-cell",
        });
      const control = (action: string, revision: number, token = host, status = 200) =>
        request("POST", events + "/wake-up/control", token, { revision, action }, status);
      const started = await trigger();
      assert.equal(started.runs.length, 2);
      assert.equal(started.variables.globalValues.wake_count, 1);
      assert.equal(started.runs[1].status, "running");
      if (skip) {
        const paused = await control("pause", started.revision);
        assert.equal(paused.runs[1].status, "paused");
        const done = await control("skip", paused.revision);
        assert.equal(done.runs[1].stepStatus.jailer, "skipped");
        assert.equal(done.runs[1].stepStatus["turn-to-cell"], "done");
      } else {
        const locked = await get(map, hero);
        assert.equal(locked.movementLocked, true);
        await request(
          "POST",
          map,
          hero,
          { version: locked.version, action: { op: "face", id: a, facing: 0 } },
          409,
        );
        // Wait for the server's scheduled walk and turn. Polling must not advance the cursor.
        const end = Date.now() + 15000;
        let view = await get(events, hero);
        while (!view.runs[0]?.currentStep && Date.now() < end) {
          await delay(100);
          view = await get(events, hero);
        }
        assert.equal(view.runs.length, 1);
        assert.match(view.runs[0].currentStep.text, /等钟楼敲三下/);
        assert.doesNotMatch(
          JSON.stringify(view),
          /secretNotes|variables|押入牢房|guard-enters|triggerId|visibleTo/,
        );
        assert.deepEqual(await get(events, ally), view);
        assert.deepEqual((await get(events, outside)).runs, []);
        await control("skip", view.revision, hero, 403);
        const paused = await control("pause", view.revision);
        assert.equal((await get(events, hero)).runs[0].status, "paused");
        await control("advance", view.revision, host, 409);
        const resumed = await control("resume", paused.revision);
        assert.deepEqual((await get(events, hero)).runs[0].currentStep, view.runs[0].currentStep);
        await control("advance", resumed.revision);
      }
      const final = await get(events);
      assert.equal(final.runs[1].status, "completed");
      assert.deepEqual(await trigger(), final);
      assert.equal(final.variables.globalValues.wake_count, 1);
      const spectator = await get(map, outside);
      assert.equal(spectator.scenes.length, 1);
      assert.equal(spectator.scenes[0].id, "corridor");
      assert.doesNotMatch(JSON.stringify(spectator), /铁门|牢房|effectId|钟楼/);
      const positions = new Set<string>();
      for (const token of [hero, ally]) {
        const current = await get(map, token);
        assert.equal(current.movementLocked, undefined);
        assert.equal(current.scenes.length, 1);
        const [cell] = current.scenes;
        assert.equal(cell.id, "cell");
        const pawn = cell.pawns.find((p: { controls?: boolean }) => p.controls);
        assert.equal(pawn.down, true);
        assert.equal(pawn.remaining, 0);
        positions.add(`${pawn.x},${pawn.y}`);
        const npc = cell.pawns.find((p: { id: string }) => p.id === guard.id);
        assert.deepEqual([npc.x, npc.y, npc.facing], [7, 4, 1]);
        assert.equal(!!npc.from, !skip);
        assert.equal(!!cell.effectId, !skip);
        if (!skip) assert.equal(cell.effect, "fade");
        const replay = await get(events, token);
        assert.equal(replay.runs[0].currentStep, undefined);
        assert.deepEqual(replay.runs[0].steps, []);
        assert.doesNotMatch(JSON.stringify(replay), /钟楼/);
      }
      assert.deepEqual(positions, new Set(["4,4", "4,5"]));
      const progress = path + "/scenario";
      assert.equal((await get(progress, hero)).chapter.resources, undefined);
      await request("PATCH", progress, host, { version: 0, chapterId: manuscript.chapters[2].id });
      const chapter = await get(progress, hero);
      assert.deepEqual(
        chapter.chapter.resources.map((r: { id: string }) => r.id),
        ["key"],
      );
      assert.doesNotMatch(JSON.stringify(chapter), /hostNotes|library|setup|guard|wake_count/);
      assert.equal((await get(progress)).release.library[0].setup.slots[0].id, "hero");
      await request("POST", path + "/end", host, {});
    }
    assert.equal(guards.size, 2);
  },
);

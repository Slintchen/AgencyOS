import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
import { loadYuqueArchiveData } from "../src/ta/archives.js";

test(
  "规则文档：精确代码格、私人授权、完整片段、撤销纠错和重启恢复",
  { timeout: 60000 },
  async () => {
    const dbName = `triangle_documents_test_${randomUUID().replaceAll("-", "")}`;
    const options = {
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName,
      logger: false,
      taOpenHeadquarters: true,
    };
    let { app, db } = await buildApp(options);
    const request = (method: string, path: string, token?: string, payload?: unknown) =>
      app.inject({
        method: method as any,
        url: "/api/v1" + path,
        headers: token ? { authorization: `Bearer ${token}` } : {},
        ...(payload === undefined ? {} : { payload: payload as any }),
      });
    const data = (r: any, status = 200) => {
      assert.equal(r.statusCode, status, r.body);
      return r.json().data;
    };
    try {
      const password = "documents-test-2026";
      const register = async (email: string) =>
        data(
          await request("POST", "/auth/register", undefined, {
            email,
            displayName: email,
            password,
          }),
          201,
        );
      const a = await register("a@documents.test"),
        b = await register("b@documents.test");
      await db.collection<UserDoc>("users").insertOne({
        _id: randomUUID(),
        email: "gm@documents.test",
        displayName: "总经理",
        role: "gm",
        passwordHash: await hashPassword(password),
        createdAt: new Date(),
      });
      const gm = data(
        await request("POST", "/auth/login", undefined, { email: "gm@documents.test", password }),
      );
      const card = data(await request("GET", "/characters/me", a.token));
      const save = async (changes: any) => {
        const current = data(await request("GET", `/gm/characters/${card.id}`, gm.token));
        return data(
          await request("PATCH", `/gm/characters/${card.id}`, gm.token, {
            version: current.version,
            ...changes,
          }),
        );
      };
      assert.equal((await request("GET", "/documents")).statusCode, 401);
      const initial = data(await request("GET", "/documents", a.token));
      assert.deepEqual(initial.unlockedCodes, ["A1"]);
      assert.equal(
        data(await request("GET", "/documents/A1", a.token)).sections[0].sourceId,
        "TA.116",
      );
      for (const track of initial.tracks)
        for (const milestone of track.milestones) {
          assert.equal(milestone.unlocked, false);
          assert.equal(Object.hasOwn(milestone, "title"), false);
        }
      const gmAccess = data(await request("GET", `/gm/characters/${card.id}/documents`, gm.token));
      const lockedTitle = gmAccess.tracks[0].milestones.find((m: any) => m.code === "D4").title;
      assert.equal(
        initial.documents.some((document: any) => document.code === "D4"),
        false,
      );
      assert.equal(
        (await request("GET", `/gm/characters/${card.id}/documents`, a.token)).statusCode,
        403,
      );
      const locked = await request("GET", "/documents/D4", a.token);
      assert.equal(locked.statusCode, 403);
      assert.equal(locked.body.includes(lockedTitle), false);
      assert.match(locked.headers["cache-control"] as string, /no-store/);
      assert.equal(
        (
          await request("PATCH", "/characters/me", a.token, {
            version: card.version,
            unlockedCodes: ["D4"],
          })
        ).statusCode,
        403,
      );
      const workLife = {
        competency: Array(30).fill("empty"),
        reality: Array(30).fill("empty"),
        anomaly: Array(30).fill("empty"),
      };
      for (const i of [0, 1, 3]) workLife.competency[i] = "marked"; // Three marks, but none on the A3 code box.
      workLife.anomaly[0] = "marked";
      workLife.anomaly[4] = "struck";
      workLife.reality[0] = "marked";
      await save({ workLife });
      assert.deepEqual(data(await request("GET", "/documents", a.token)).unlockedCodes, [
        "A1",
        "C4",
        "H4",
      ]);
      assert.equal((await request("GET", "/documents/A3", a.token)).statusCode, 403);
      assert.equal((await request("GET", "/documents/U2", a.token)).statusCode, 403);
      assert.equal((await request("GET", "/documents/H4", b.token)).statusCode, 403);
      workLife.competency[2] = "marked";
      workLife.competency[5] = "marked";
      const updated = await save({ workLife });
      assert.ok(updated.unlockedCodes.includes("D4"));
      const d4 = await request("GET", "/documents/D4", a.token);
      const document = data(d4);
      const translatedD4 = (await loadYuqueArchiveData()).records.find(
        (record) => record.code === "D4",
      );
      assert.deepEqual(
        document.sections.map((s: any) => s.sourceId),
        translatedD4 ? [translatedD4.id] : ["TA.152", "TA.153"],
      );
      if (translatedD4) {
        assert.equal(document.sourceCommit, null);
        assert.equal(document.sourceInfo.url, translatedD4.sourceInfo.url);
        assert.equal(document.sections[0].markdown, translatedD4.markdown);
      }
      assert.ok(document.sections.every((s: any) => !s.markdown.includes("<!-- source-file:")));
      assert.match(d4.headers["cache-control"] as string, /no-store/);
      assert.match(d4.headers.vary as string, /Authorization/);
      assert.equal((await request("GET", "/documents/D5", a.token)).statusCode, 403);
      assert.equal((await request("GET", "/documents/ZZ99", a.token)).statusCode, 400);
      // GM preparation alone grants no permissions.
      data(await request("GET", "/documents/B1", gm.token));
      assert.equal((await request("GET", "/documents/B1", a.token)).statusCode, 403);
      workLife.anomaly[0] = "struck";
      await save({ workLife });
      data(await request("GET", "/documents/H4", a.token));
      await save({ unlockedCodes: ["A1", "B1"] }); // Correct H4 grant after the mark has been removed.
      assert.equal((await request("GET", "/documents/H4", a.token)).statusCode, 403);
      data(await request("GET", "/documents/B1", a.token));
      assert.equal(
        (
          await request("PATCH", `/gm/characters/${card.id}`, gm.token, {
            version: data(await request("GET", "/characters/me", a.token)).version,
            unlockedCodes: ["Z99"],
          })
        ).statusCode,
        400,
      );
      // Check all paper-sheet milestones against the canonical knowledge-base mapping.
      const rules = JSON.parse(
        await readFile(
          new URL("../../../knowledge-base/data/core-rules.json", import.meta.url),
          "utf8",
        ),
      );
      for (const track of gmAccess.tracks)
        assert.deepEqual(
          Object.fromEntries(track.milestones.map((m: any) => [m.position, m.code])),
          rules[`${track.id}_track_code_positions`],
        );
      await save({
        workLife: {
          competency: Array(30).fill("marked"),
          reality: Array(30).fill("marked"),
          anomaly: Array(30).fill("marked"),
        },
      });
      const all = data(await request("GET", "/documents", a.token));
      assert.equal(all.tracks.flatMap((t: any) => t.milestones).length, 27);
      for (const track of all.tracks)
        for (const milestone of track.milestones) {
          assert.equal(milestone.unlocked, true);
          data(await request("GET", `/documents/${milestone.code}`, a.token));
        }
      await app.close();
      ({ app, db } = await buildApp(options));
      data(await request("GET", "/documents/D4", a.token));
      assert.deepEqual(data(await request("GET", "/documents", b.token)).unlockedCodes, ["A1"]);
      const empty = {
        competency: Array(30).fill("empty"),
        reality: Array(30).fill("empty"),
        anomaly: Array(30).fill("empty"),
      };
      await save({ workLife: empty, unlockedCodes: [] });
      assert.deepEqual(data(await request("GET", "/documents", a.token)).unlockedCodes, ["A1"]);
      // Existing cards with marked tracks become readable without publishing the whole source index.
      await db
        .collection("characters")
        .updateOne({ _id: card.id as any }, { $set: { "workLife.anomaly.0": "marked" } });
      data(await request("GET", "/documents/H4", a.token));
    } finally {
      assert.equal(db.databaseName, dbName);
      await db.dropDatabase();
      await app.close();
    }
  },
);

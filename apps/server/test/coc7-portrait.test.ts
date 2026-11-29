import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Binary, Collection } from "mongodb";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
import { statKeys } from "../src/coc7/rules.js";

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  Buffer.from("portrait-test-png"),
]);
const jpeg = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.from("portrait-test-jpeg")]);

test("CoC7：立绘上传、更换、移除与读取权限，不改变人物卡版本", { timeout: 120000 }, async () => {
  const dbName = "triangle_coc_portrait_test_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName,
    logger: false,
  });
  const request = (method: string, path: string, token?: string, payload?: unknown) =>
    app.inject({
      method: method as any,
      url: "/api/v1" + path,
      headers: token ? { authorization: "Bearer " + token } : {},
      ...(payload === undefined ? {} : { payload }),
    });
  const data = (r: any, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };
  const boundary = "----CocPortraitBoundary";
  const upload = (path: string, token: string, file: Buffer, name = "portrait.png") =>
    app.inject({
      method: "POST",
      url: "/api/v1" + path,
      headers: {
        authorization: "Bearer " + token,
        "content-type": "multipart/form-data; boundary=" + boundary,
      },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        ),
        file,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
  const password = "Coc-portrait-test-5821!";
  try {
    const players: any[] = [];
    for (const name of ["立绘甲", "立绘乙"])
      players.push(
        data(
          await request("POST", "/auth/register", undefined, {
            email: randomUUID() + "@portrait.test",
            displayName: name,
            password,
          }),
          201,
        ),
      );
    await db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      email: "keeper@portrait.test",
      displayName: "keeper",
      role: "gm",
      passwordHash: await hashPassword(password),
      createdAt: new Date(),
    });
    const gm = data(
      await request("POST", "/auth/login", undefined, {
        email: "keeper@portrait.test",
        password,
      }),
    );
    const [owner, stranger] = players;
    const batch = data(await request("POST", "/coc7/generation-batches", owner.token), 201);
    let card = data(
      await request("POST", "/coc7/characters", owner.token, {
        batchId: batch.id,
        method: "point_buy",
        stats: Object.fromEntries(statKeys.map((k) => [k, 50])),
        profile: { name: "有照片的人", age: 25, occupationId: "occ-2" },
      }),
      201,
    );
    const path = "/coc7/characters/" + card.id + "/portrait";
    const stored = () => db.collection("coc7Portraits").countDocuments({ cardId: card.id });
    assert.equal(card.portrait, null);
    assert.equal((await request("GET", path, owner.token)).statusCode, 404);

    const first = data(await upload(path, owner.token, png), 201);
    assert.equal(first.portrait.mimeType, "image/png");
    assert.equal(first.portrait.size, png.length);
    assert.equal(first.version, card.version, "a portrait leaves the card version alone");
    const image = await request("GET", path, owner.token);
    assert.equal(image.statusCode, 200);
    assert.equal(image.headers["content-type"], "image/png");
    assert.equal(image.headers["cache-control"], "private, no-store");
    assert.deepEqual(image.rawPayload, png);
    assert.equal((await request("GET", path, gm.token)).statusCode, 200);
    assert.equal((await request("GET", path, stranger.token)).statusCode, 404);
    assert.equal((await request("GET", path)).statusCode, 401);
    assert.equal((await upload(path, stranger.token, png)).statusCode, 404);
    assert.equal((await request("DELETE", path, stranger.token)).statusCode, 404);
    const listed = data(await request("GET", "/coc7/characters", owner.token));
    assert.equal(listed.find((c: any) => c.id === card.id).portrait.id, first.portrait.id);

    const notImage = await upload(path, owner.token, Buffer.from("not an image"), "a.txt");
    assert.equal(notImage.statusCode, 400);
    assert.equal(notImage.json().error.code, "COC_PORTRAIT");
    const tooLarge = await upload(
      path,
      owner.token,
      Buffer.concat([png, Buffer.alloc(4 * 1024 * 1024)]),
    );
    assert.equal(tooLarge.statusCode, 413);
    assert.equal(tooLarge.json().error.code, "COC_PORTRAIT_TOO_LARGE", "the documented code");
    assert.equal(await stored(), 1, "rejected uploads store nothing");

    // The card update fails. Its outcome cannot be known, so the stored picture is kept for
    // cleanup instead of being deleted, and the card keeps its picture.
    const realUpdate = Collection.prototype.findOneAndUpdate;
    Collection.prototype.findOneAndUpdate = function (this: Collection, ...args: unknown[]) {
      if (this.collectionName === "coc7Characters") throw new Error("injected card update failure");
      return (realUpdate as (...a: unknown[]) => unknown).apply(this, args);
    } as typeof realUpdate;
    try {
      assert.equal((await upload(path, owner.token, jpeg, "portrait.jpg")).statusCode, 500);
    } finally {
      Collection.prototype.findOneAndUpdate = realUpdate;
    }
    assert.equal(await stored(), 2, "the unconfirmed picture is kept for cleanup");
    assert.equal(
      data(await request("GET", "/coc7/characters/" + card.id, owner.token)).portrait.id,
      first.portrait.id,
      "and the card keeps its picture",
    );

    // Replaces one method of one collection for the length of `run`.
    type Method =
      "findOneAndUpdate" | "findOne" | "deleteOne" | "insertOne" | "updateOne" | "deleteMany";
    type Real = (...args: unknown[]) => unknown;
    const swap = async <T>(
      method: Method,
      collection: string,
      fake: (real: Real, self: Collection, args: unknown[]) => unknown,
      run: () => Promise<T>,
    ) => {
      const proto = Collection.prototype as unknown as Record<Method, Real>;
      const real = proto[method];
      proto[method] = function (this: Collection, ...args: unknown[]) {
        return this.collectionName === collection ? fake(real, this, args) : real.apply(this, args);
      };
      try {
        return await run();
      } finally {
        proto[method] = real;
      }
    };
    const fail = (what: string) => () => {
      throw new Error("injected " + what);
    };
    // Moves this card's pictures past the settling time that protects fresh uploads.
    const age = () =>
      db
        .collection("coc7Portraits")
        .updateMany({ cardId: card.id }, { $set: { claimedAt: new Date(Date.now() - 3600000) } });
    // Runs the cleanup a starting server does.
    const sweepNow = async () => {
      const other = await buildApp({
        mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
        dbName,
        logger: false,
      });
      await other.app.ready();
      await other.app.close();
    };

    // The card update is written but its reply is lost: the upload took effect, so it succeeds and
    // the picture the card names stays readable. The replaced picture waits for cleanup.
    const confirmed = data(
      await swap(
        "findOneAndUpdate",
        "coc7Characters",
        async (real, self, args) => {
          await real.apply(self, args);
          throw new Error("injected lost reply");
        },
        () => upload(path, owner.token, jpeg, "portrait.jpg"),
      ),
      201,
    );
    assert.equal(confirmed.portrait.mimeType, "image/jpeg");
    assert.deepEqual((await request("GET", path, owner.token)).rawPayload, jpeg);
    assert.equal(await stored(), 3, "the replaced picture waits for cleanup");

    // Neither the update nor the re-read answers: the new picture may be in use, so it stays.
    let updateTried = false;
    const unknown = await swap(
      "findOneAndUpdate",
      "coc7Characters",
      () => {
        updateTried = true;
        throw new Error("injected update failure");
      },
      () =>
        swap(
          "findOne",
          "coc7Characters",
          (real, self, args) => (updateTried ? fail("read failure")() : real.apply(self, args)),
          () => upload(path, owner.token, png),
        ),
    );
    assert.equal(unknown.statusCode, 500);
    assert.equal(await stored(), 4, "an unconfirmed picture is kept");

    // Past the settling time, start-up cleanup removes every picture the card does not name.
    await age();
    const restarted = await buildApp({
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName,
      logger: false,
    });
    await restarted.app.ready();
    await restarted.app.close();
    assert.equal(await stored(), 1, "start-up cleanup keeps only the named picture");
    assert.deepEqual((await request("GET", path, owner.token)).rawPayload, jpeg);

    // The update reports an error, and the write lands only after the upload has answered. The
    // picture was kept, so the card's new picture is readable once the write arrives.
    let landed: Promise<unknown> = Promise.resolve();
    const late = await swap(
      "findOneAndUpdate",
      "coc7Characters",
      (real, self, args) => {
        landed = new Promise((done) => setTimeout(done, 300)).then(() => real.apply(self, args));
        throw new Error("injected connection loss");
      },
      () => upload(path, owner.token, png),
    );
    assert.equal(late.statusCode, 500);
    await landed;
    const lateImage = await request("GET", path, owner.token);
    assert.equal(lateImage.statusCode, 200, "the late write names a picture that still exists");
    assert.deepEqual(lateImage.rawPayload, png);
    assert.equal(await stored(), 2);

    // The insert's reply arrives only after cleanup has run past the settling time: cleanup
    // removed the picture, so the upload's claim finds nothing and the card is left alone.
    const shownBefore = (await request("GET", path, owner.token)).rawPayload;
    const slowInsert = await swap(
      "insertOne",
      "coc7Portraits",
      async (real, self, args) => {
        const result = await real.apply(self, args);
        await age();
        await sweepNow();
        return result;
      },
      () => upload(path, owner.token, jpeg, "portrait.jpg"),
    );
    assert.equal(slowInsert.statusCode, 409);
    assert.equal(slowInsert.json().error.code, "COC_PORTRAIT_RETRY");
    assert.deepEqual((await request("GET", path, owner.token)).rawPayload, shownBefore);

    // The card update is held up past the settling time after the claim and cleanup removes the
    // picture first: the card goes back to its previous picture instead of naming a missing one.
    const slowUpdate = await swap(
      "findOneAndUpdate",
      "coc7Characters",
      async (real, self, args) => {
        await age();
        await sweepNow();
        return real.apply(self, args);
      },
      () => upload(path, owner.token, jpeg, "portrait.jpg"),
    );
    assert.equal(slowUpdate.statusCode, 409);
    assert.equal(slowUpdate.json().error.code, "COC_PORTRAIT_RETRY");
    const shownAfter = await request("GET", path, owner.token);
    assert.equal(shownAfter.statusCode, 200, "the card never names a missing picture");
    assert.deepEqual(shownAfter.rawPayload, shownBefore);
    assert.equal(await stored(), 1, "only the named picture is left");

    // Cleanup has already picked an unnamed picture (a paused upload, its claim expired) when the
    // upload resumes and names it, and only then cleanup goes on to remove it. The picture is in
    // use by then, so it must stay.
    const paused = randomUUID();
    await db.collection("coc7Portraits").insertOne({
      _id: paused as any,
      cardId: card.id,
      ownerId: owner.user.id,
      uploadedBy: owner.user.id,
      mimeType: "image/jpeg",
      size: jpeg.length,
      data: new Binary(jpeg),
      createdAt: new Date(Date.now() - 3600000),
      claimedAt: new Date(Date.now() - 3600000),
    });
    let resumed = false;
    // The upload's naming lands right before cleanup's first write, whichever write that is.
    const resume = async () => {
      if (resumed) return;
      resumed = true;
      await db.collection("coc7Characters").findOneAndUpdate(
        { _id: card.id as any },
        {
          $set: {
            portrait: {
              id: paused,
              mimeType: "image/jpeg",
              size: jpeg.length,
              updatedAt: new Date(),
            },
          },
        },
      );
    };
    await swap(
      "updateOne",
      "coc7Characters",
      async (real, self, args) => {
        await resume();
        return real.apply(self, args);
      },
      () =>
        swap(
          "deleteMany",
          "coc7Portraits",
          async (real, self, args) => {
            await resume();
            return real.apply(self, args);
          },
          sweepNow,
        ),
    );
    assert.equal(resumed, true, "cleanup reached the paused picture");
    const resumedImage = await request("GET", path, owner.token);
    assert.equal(resumedImage.statusCode, 200, "a picture named before its removal stays");
    assert.deepEqual(resumedImage.rawPayload, jpeg);

    // An upload pauses before naming its picture. Cleanup retires and deletes that picture, then
    // retires more than fifty other pictures of the same card. When the upload resumes, it still
    // must not name its deleted picture, however many retirements came between.
    const leftover = (n: number) => ({
      _id: randomUUID() as any,
      cardId: card.id,
      ownerId: owner.user.id,
      uploadedBy: owner.user.id,
      mimeType: "image/png",
      size: png.length,
      data: new Binary(png),
      createdAt: new Date(Date.now() - 3600000 - n),
      claimedAt: new Date(Date.now() - 3600000 - n),
    });
    let pausedOnce = false;
    const longPause = await swap(
      "findOneAndUpdate",
      "coc7Characters",
      async (real, self, args) => {
        if (!pausedOnce) {
          pausedOnce = true;
          await age();
          await sweepNow();
          await db
            .collection("coc7Portraits")
            .insertMany(Array.from({ length: 51 }, (_, n) => leftover(n)));
          await sweepNow();
        }
        return real.apply(self, args);
      },
      () => upload(path, owner.token, png),
    );
    assert.equal(longPause.statusCode, 409, longPause.body);
    assert.equal(longPause.json().error.code, "COC_PORTRAIT_RETRY");
    const afterPause = await request("GET", path, owner.token);
    assert.equal(afterPause.statusCode, 200, "the card never names a deleted picture");
    assert.deepEqual(afterPause.rawPayload, jpeg);
    assert.equal(await stored(), 1, "cleanup removed the paused upload's picture and the rest");

    // The change takes effect but deleting the old picture fails: still a success.
    const swapped = data(
      await swap("deleteOne", "coc7Portraits", fail("delete failure"), () =>
        upload(path, owner.token, png),
      ),
      201,
    );
    assert.equal(swapped.portrait.mimeType, "image/png");
    const cleared = data(
      await swap("deleteOne", "coc7Portraits", fail("delete failure"), () =>
        request("DELETE", path, owner.token),
      ),
    );
    assert.equal(cleared.portrait, null);
    assert.equal(await stored(), 2, "the unnamed picture waits for cleanup");
    // The next change of the card collects leftovers past the settling time.
    await age();
    data(await upload(path, owner.token, png), 201);
    assert.equal(await stored(), 1, "the next change collects older leftovers");

    // Enrolment locks the sheet, not the picture; a keeper's approval stays valid.
    const scenario = data(
      await request("POST", "/coc7/scenarios", gm.token, {
        title: "合影",
        capacity: 2,
        pointBuy: true,
        pointCap: 400,
      }),
      201,
    );
    data(
      await request("POST", "/coc7/scenarios/" + scenario.id + "/join", owner.token, {
        characterId: card.id,
      }),
    );
    card = data(await request("GET", "/coc7/characters/" + card.id, owner.token));
    assert.equal(card.editAccess.enrolled, true);
    const second = data(await upload(path, owner.token, jpeg, "portrait.jpg"), 201);
    assert.notEqual(second.portrait.id, first.portrait.id);
    assert.equal(second.version, card.version);
    assert.equal(await stored(), 1, "the replaced picture is deleted");
    assert.equal((await request("GET", path, owner.token)).headers["content-type"], "image/jpeg");

    const byGm = data(await upload(path, gm.token, png), 201);
    assert.equal(byGm.portrait.mimeType, "image/png");
    const removed = data(await request("DELETE", path, owner.token));
    assert.equal(removed.portrait, null);
    assert.equal(removed.version, card.version);
    assert.equal(await stored(), 0);
    assert.equal((await request("GET", path, owner.token)).statusCode, 404);
    data(await request("DELETE", path, owner.token), 200);
  } finally {
    await db.dropDatabase();
    await app.close();
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { ids, socialFixture } from "./social-helpers.js";

for (const kind of ["generic", "investigation"] as const) {
  test(`${kind}: a preview gives no seat; race for the last place, leave, and retry`, async (t) => {
    const {
      account,
      table,
      scenario,
      card,
      post,
      get,
      data,
      rejected,
      roomCode,
      friends,
      preview,
      social,
      invite,
    } = await socialFixture(t);
    const host = await account("host", "gm");
    const candidates = [await account("alice"), await account("bob")];
    const gm = await account("unrelated", "gm");
    const coc = kind === "investigation";
    const { id } = await (coc ? scenario : table)(host, "最后一席");
    const root = `/tables/${id}`;
    const path = coc ? `/coc7/scenarios/${id}` : root;
    const { code } = data(await roomCode(host, id));
    const bodies = await Promise.all(
      candidates.map(async (who) => {
        const { admission } = data(
          await preview(who, { code: code.toLowerCase().replaceAll("-", " ") }),
        );
        return { admission, ...(coc && { characterId: (await card(who)).id }) };
      }),
    );
    for (const outsider of [gm, candidates[0]]) {
      for (const suffix of [
        "board",
        "messages",
        "channels",
        "sheets",
        "rulebooks",
        "scenario",
        "tactical",
        "music",
      ]) {
        rejected(
          await get(outsider, `${root}/${suffix}`, bodies[0].admission),
          404,
          "TABLE_NOT_FOUND",
        );
      }
      rejected(
        await friends(outsider, { action: "requestSeat", tableId: id, userId: host.id }),
        404,
      );
    }
    const results = await Promise.all(
      candidates.map((who, i) => post(who, path + "/join", bodies[i])),
    );
    const index = results.findIndex((r) => r.statusCode === 200);
    assert.notEqual(index, -1, results.map((r) => r.statusCode).join(","));
    const winner = candidates[index],
      loser = candidates[1 - index];
    assert.ok([400, 409, 422].includes(results[1 - index].statusCode), results[1 - index].body);
    const seats = async () => {
      const view = data(await get(host, path));
      return coc ? view.participants.map((p: { userId: string }) => p.userId) : ids(view.players);
    };
    assert.deepEqual(await seats(), [winner.id]);
    data(await post(winner, path + "/join", bodies[index]));
    rejected(await invite(winner, id, loser), 404);
    data(await friends(winner, { action: "requestSeat", tableId: id, userId: host.id }));
    assert.deepEqual(ids((await social(host)).incoming), [winner.id]);
    data(await post(winner, path + "/leave", {}));
    rejected(await get(winner, path), 404);
    data(await post(loser, path + "/join", bodies[1 - index]));
    assert.deepEqual(await seats(), [loser.id]);
    if (coc) {
      const { version, participants } = data(await get(host, path));
      const { characterId } = participants[0];
      data(await post(host, path + "/dismiss", { userId: loser.id, version, characterId }));
      rejected(await preview(loser, { code }), 404);
      rejected(await post(loser, path + "/join", bodies[1 - index]), 404);
      assert.deepEqual(await seats(), []);
    } else {
      data(await post(host, path + "/start"));
      rejected(await preview(winner, { code }), 404);
      rejected(await post(winner, path + "/join", bodies[index]), 404);
      assert.deepEqual((await social(host)).hosting, []);
    }
  });
}

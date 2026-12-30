import assert from "node:assert/strict";
import test from "node:test";
import { data, fails, fakeUrl, startCandidate } from "./fixtures/music-candidate.js";
import { command } from "./fixtures/music-client.js";

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test(
  "music audience: live CoC7 seats, not room membership or another table's keeper",
  { timeout: 30000 },
  async (t) => {
    const { actor, db, io, tables, investigation, mock } = await startCandidate(t);
    const people = await Promise.all(
      [
        "kp",
        "stay",
        "left",
        "gmplayer",
        "four",
        "five",
        "observer",
        "successor",
        "otherkp",
        "outside",
      ].map(actor),
    );
    const [kp, stay, left, gmPlayer, four, five, observer, successor, otherKp, outside] = people;
    for (const gm of [observer, gmPlayer, successor]) {
      await db
        .collection<{ _id: string; role: string }>("users")
        .updateOne({ _id: gm.id }, { $set: { role: "gm" } });
      const me = await gm.request("GET", "/auth/me");
      assert.equal(me.json().data.role, "gm");
      gm.user.role = "gm";
    }
    assert.equal(kp.user.role, "player");
    const players = [stay, left, gmPlayer, four, five];
    const a = await investigation(
      kp.id,
      players.map((p) => p.id),
    );
    const b = await investigation(kp.id, [left.id]);
    const c = await investigation(otherKp.id);
    const host = kp.at(a);
    const legacy = `/coc7/scenarios/${a}/music`;
    mock.connected.set(kp.id, "private-marker-owner");
    for (const p of people) mock.permitted.set(p.id, "private-marker-listener");

    // Only replace the transport. Include stale connections deliberately; leave is per room.
    const deliveries: { room: string; id: string; event: string; body: string }[] = [];
    const evicted = new Set<string>();
    let beforeSend: (() => Promise<void>) | undefined;
    let notice = signal();
    let remaining = 1;
    t.mock.method(io, "in", (room: string) => ({
      async fetchSockets() {
        if (room === `table:${a}` && beforeSend) {
          const hold = beforeSend;
          beforeSend = undefined;
          await hold();
        }
        return people
          .filter((p) => !evicted.has(`${room}:${p.id}`))
          .map(({ id, user }) => ({
            data: { user },
            leave(target: string) {
              evicted.add(`${target}:${id}`);
            },
            emit(event: string, payload: unknown) {
              // Transferring a scenario also invalidates its tactical view and listing.
              if (
                event === "table:tactical" ||
                (event === "coc7:changed" && (payload as { topic: string }).topic === "scenario")
              )
                return;
              deliveries.push({ room, id, event, body: JSON.stringify(payload) });
              // A never-playing observer stays in both channels. The old notice follows the summary.
              if (id === observer.id && event === "coc7:changed" && --remaining === 0)
                notice.resolve();
            },
          }));
      },
    }));

    type Person = typeof kp;
    const ids = (group: Person[]) => group.map((p) => p.id).sort();
    async function check(
      tableId: string,
      seats: Person[],
      viewers: Person[],
      version: number,
      noticeCount = 1,
    ) {
      await notice.promise;
      notice = signal();
      remaining = 1;
      const events = deliveries.splice(0);
      for (const d of events) {
        assert.equal(d.room, `table:${tableId}`);
        assert.doesNotMatch(
          d.body,
          /private-marker|audio\.invalid|fixture|songId|_ops|owner|account|tracks|operationId/,
        );
        for (const p of people) assert.ok(!d.body.includes(p.id));
        if (d.event !== "table:music") {
          assert.equal(d.event, "coc7:changed");
          assert.deepEqual(JSON.parse(d.body), { tableId, topic: "music" });
        }
      }
      const notices = events.filter((d) => d.event === "coc7:changed");
      assert.deepEqual(
        notices.map((d) => d.id).sort(),
        Array.from({ length: noticeCount }, () => ids([...seats, ...viewers]))
          .flat()
          .sort(),
      );
      const summaries = events.filter((d) => d.event === "table:music");
      // Legacy invalidations have no playback content. Only the current term may announce play.
      for (const p of people) {
        const received = summaries
          .filter((d) => d.id === p.id)
          .map((d) => JSON.parse(d.body).version);
        assert.deepEqual(received, seats.includes(p) ? [version] : []);
      }
      const bodies = new Set(summaries.map((d) => d.body));
      assert.equal(bodies.size, 1);
      const view = JSON.parse([...bodies][0]);
      assert.equal(view.tableId, tableId);
      assert.equal(view.module, "coc7");
      assert.equal(view.title, tableId === a ? "甲桌曲名" : "乙桌曲名");
      assert.deepEqual(
        Object.keys(view).sort(),
        [
          "tableId",
          "module",
          "version",
          "queueVersion",
          "currentId",
          "title",
          "playing",
          "loop",
          "position",
          "startedAt",
          "serverTime",
          "sourceRevision",
        ].sort(),
      );
      return view;
    }

    const initial = [kp, ...players];
    const watchers = [observer, successor];
    const bind = command(1, "bind", { provider: "fixture" });
    data(await host.command(command(0, "add", { input: "123", title: "甲桌曲名" })));
    const first = await check(a, initial, watchers, 1);
    data(await host.consent(bind));
    const bound = await check(a, initial, watchers, 2);
    data(await kp.at(b).command(command(0, "add", { input: "456", title: "乙桌曲名" })));
    const second = await check(b, [kp, left], [...watchers, gmPlayer], 1);
    assert.notEqual(first.currentId, second.currentId);
    assert.equal(data(await kp.at(b).binding()).bound, false);
    assert.deepEqual(data(await kp.accounts()).accounts[0].tableIds, [a]);
    assert.equal(data(await otherKp.at(c).read()).version, 0);
    assert.equal(evicted.has(`table:${a}:${otherKp.id}`), true);
    assert.equal(evicted.has(`table:${a}:${outside.id}`), true);

    async function excluded(p: Person) {
      const client = p.at(a);
      for (const result of await Promise.all([
        client.read(2),
        client.queue(),
        client.binding(),
        client.source(first.currentId),
        client.command(command(2, "play")),
        client.consent(bind),
      ])) {
        fails(result, 403, "TABLE_MUSIC_SEAT");
        assert.doesNotMatch(result.body, /甲桌曲名|乙桌曲名/);
      }
      fails(await p.request("GET", legacy), 403, "COC_MUSIC_ACCESS");
      fails(
        await p.request("GET", `${legacy}/tracks/${first.currentId}/source`),
        403,
        "COC_MUSIC_ACCESS",
      );
    }
    for (const p of [observer, successor, otherKp, outside]) await excluded(p);

    // Hold the committed play before its audience is resolved. A player leaves, a GM
    // returns to observing and an observing GM takes over before the transport resumes.
    const entered = signal(),
      resume = signal();
    beforeSend = () => {
      entered.resolve();
      return resume.promise;
    };
    const play = command(2, "play");
    const adapter = tables.module("coc7")!;
    remaining = 2;
    try {
      assert.deepEqual(data(await host.command(play)), { version: 3 });
      await entered.promise;
      assert.equal(data(await left.at(a).source(first.currentId)).url, fakeUrl);
      const scenarios = db.collection<{ _id: string; participants: { userId: string }[] }>(
        "coc7Scenarios",
      );
      await scenarios.updateOne(
        { _id: a },
        { $set: { participants: [stay, four, five].map((p) => ({ userId: p.id })) } },
      );
      assert.equal(await adapter.transferHost(a, successor.user), "moved");
    } finally {
      resume.resolve();
    }
    const current = [successor, stay, four, five];
    const stop = await check(a, current, [observer, gmPlayer], 4, 2);
    assert.equal(stop.playing, false);
    assert.notEqual(stop.sourceRevision, bound.sourceRevision);
    assert.equal(stop.currentId, first.currentId);
    assert.equal(stop.queueVersion, 1);
    for (const p of [kp, left, gmPlayer]) await excluded(p);
    for (const p of current) {
      const fresh = data(await p.at(a).read(3));
      assert.deepEqual({ ...fresh, serverTime: stop.serverTime }, stop);
      fails(await p.at(a).source(first.currentId), 409, "TABLE_MUSIC_CURRENT");
    }
    assert.deepEqual(data(await successor.at(a).binding()), {
      bound: false,
      version: 4,
      provider: null,
      scope: null,
    });
    assert.deepEqual(data(await successor.at(a).queue()), {
      queueVersion: 1,
      tracks: [{ id: first.currentId, title: "甲桌曲名" }],
    });
    assert.deepEqual(data(await kp.accounts()).accounts[0].tableIds, []);
    assert.deepEqual(
      mock.lookups.map((q) => q.listenerId),
      [left.id],
    );

    // The same sockets still have their seats in B. Even a retry after A → B → A
    // returns the stopped revision instead of replaying the old consent or play.
    data(await kp.at(b).command(command(1, "play")));
    const other = await check(b, [kp, left], [...watchers, gmPlayer], 2);
    assert.equal(other.playing, true);
    assert.equal(data(await left.at(b).source(second.currentId)).url, fakeUrl);
    assert.equal(await adapter.transferHost(a, kp.user), "moved");
    // An evicted socket does not silently rejoin A when its owner becomes keeper again.
    const back = await check(a, [stay, four, five], [...watchers, gmPlayer], 5);
    assert.equal(back.playing, false);
    assert.notEqual(back.sourceRevision, stop.sourceRevision);
    assert.deepEqual(data(await host.consent(bind)), { version: 5 });
    assert.deepEqual(data(await host.command(play)), { version: 5 });
    assert.equal(data(await host.binding()).bound, false);
    fails(await host.source(first.currentId), 409, "TABLE_MUSIC_CURRENT");
    assert.deepEqual(data(await left.at(b).read(2)), { unchanged: true, version: 2 });
    assert.deepEqual(deliveries, []);
    // The new term still supports a fresh, explicit play even though the host ID is A again.
    data(await host.command(command(5, "play")));
    const fresh = await check(a, [stay, four, five], [...watchers, gmPlayer], 6);
    assert.equal(fresh.playing, true);
  },
);

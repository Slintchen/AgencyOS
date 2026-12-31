import assert from "node:assert/strict";
import test from "node:test";
import { ids, person, socialFixture } from "./social-helpers.js";

const options = { timeout: 120_000 };

test("好友：同名账号、交叉申请须显式同意、换码、撤回、忽略与关闭申请", options, async (t) => {
  const { account, social, friends, data, rejected } = await socialFixture(t);
  const a = await account("alice");
  const b = await account("bob", "player", "同名玩家");
  const c = await account("carol", "player", "同名玩家");
  const { code } = await social(b);
  assert.match(code, /^F-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.notEqual(code, (await social(c)).code);
  const request = { action: "request", code };
  rejected(await friends(a, { ...request, message: "不可附言" }), 400);
  rejected(await friends(b, request), 400);
  data(await friends(a, request));
  assert.deepEqual((await social(a)).outgoing, [person(b)]);
  assert.deepEqual((await social(b)).incoming, [person(a)]);
  assert.deepEqual((await social(c)).incoming, []);
  rejected(await friends(b, { action: "request", code: (await social(a)).code }), 409);
  assert.deepEqual((await social(b)).friends, []);
  data(await friends(b, { action: "accept", userId: a.id }));
  data(await friends(b, { action: "rotate" }));
  const rotated = await social(b);
  assert.notEqual(rotated.code, code);
  assert.deepEqual(rotated.incoming, []);
  assert.deepEqual(rotated.friends, [person(a)]);
  assert.deepEqual((await social(a)).friends, [person(b)]);
  rejected(await friends(c, request), 404);
  const next = { action: "request", code: rotated.code };
  data(await friends(b, { action: "settings", accepting: false }));
  assert.equal((await social(b)).accepting, false);
  rejected(await friends(c, next), 404);
  data(await friends(b, { action: "settings", accepting: true }));
  data(await friends(c, next));
  data(await friends(c, { action: "withdraw", userId: b.id }));
  assert.deepEqual((await social(b)).incoming, []);
  data(await friends(c, next));
  data(await friends(b, { action: "ignore", userId: c.id }));
  assert.deepEqual((await social(c)).outgoing, []);
  rejected(await friends(c, next), 429, "SOCIAL_LIMIT");
});

test("非公开桌：大厅与个人列表分离，定向邀请不授予旁观、转发或代邀权限", options, async (t) => {
  const {
    account,
    befriend,
    table,
    scenario,
    social,
    data,
    rejected,
    get,
    post,
    invite,
    preview,
    connect,
  } = await socialFixture(t);
  const host = await account("host", "gm");
  const player = await account("invited");
  const friend = await account("uninvited");
  const guest = await account("guest");
  const gm = await account("observer", "gm");
  await befriend(host, player);
  await befriend(host, friend);
  const observer = await connect(gm);
  const recipient = await connect(player);
  const generic = await table(host, "无名小组");
  const coc = await scenario(host, "隐藏的港湾");
  const path = `/tables/${generic.id}`;
  const investigation = `/coc7/scenarios/${coc.id}`;
  assert.deepEqual(ids((await social(host)).hosting), [generic.id, coc.id].sort());
  for (const who of [host, player, friend, guest, gm]) {
    assert.deepEqual(data(await get(who, "/tables")), []);
    assert.deepEqual(data(await get(who, "/coc7/scenarios")), []);
    assert.deepEqual(data(await get(who, "/coc7/scenarios/page?limit=1")), {
      items: [],
      nextCursor: null,
    });
    assert.deepEqual(
      ids(data(await get(who, "/tables?scope=mine"))),
      who === host ? [generic.id] : [],
    );
    assert.deepEqual(
      ids(data(await get(who, "/coc7/scenarios/page?scope=mine")).items),
      who === host ? [coc.id] : [],
    );
    if (who === host) continue;
    rejected(await get(who, path), 404);
    rejected(await get(who, investigation), 404);
    rejected(await post(who, path + "/join", {}), 404);
  }
  await Promise.all([invite(host, generic.id, player), invite(host, generic.id, player)]).then(
    (responses) => {
      for (const response of responses) data(response);
    },
  );
  const { received } = await social(player);
  assert.equal(received.length, 1);
  const [item] = received;
  assert.deepEqual(item.from, person(host));
  assert.deepEqual(item.to, person(player));
  assert.equal(item.room.id, generic.id);
  assert.equal(item.room.visibility, "unlisted");
  assert.deepEqual((await social(host)).sent, received);
  assert.deepEqual((await social(friend)).received, []);
  const source = { invitationId: item.id };
  rejected(await preview(friend, source), 404);
  rejected(await post(gm, `/table-invitations/${item.id}/dismiss`, {}), 404);
  const { admission } = data(await preview(player, source));
  rejected(await get(player, path, admission), 404);
  rejected(await post(friend, path + "/join", { admission }), 404);
  assert.deepEqual(data(await get(player, "/tables?scope=mine")), []);
  assert.equal(await observer.join(generic.id), false);
  assert.equal(await observer.join(coc.id), false);
  assert.equal(await recipient.join(generic.id), false);
  const notices = recipient.events.filter(({ event }) => event === "social:changed");
  assert.ok(notices.length > 0);
  for (const n of notices) assert.deepEqual(n.payload, {});
  assert.ok(!observer.events.some(({ event }) => event === "social:changed"));
  const seat = data(await post(player, path + "/join", { admission }));
  assert.equal(seat.access.member, true);
  assert.deepEqual(ids(seat.players), [player.id]);
  assert.equal(await recipient.join(generic.id), true);
  assert.deepEqual((await social(player)).received, []);
  assert.deepEqual(ids(data(await get(player, "/tables?scope=mine"))), [generic.id]);
  assert.deepEqual(data(await get(player, "/tables")), []);
  assert.deepEqual(ids(data(await post(player, path + "/join", {})).players), [player.id]);
  data(await post(player, path + "/leave"));
  rejected(await get(player, path), 404);
  rejected(await post(player, path + "/join", { admission }), 404);
  assert.deepEqual(data(await get(player, "/tables?scope=mine")), []);
  assert.equal(await recipient.join(generic.id), false);

  // Positive controls: the same observer receives public list events over the same socket.
  const listed = await table(host, "公开团", { visibility: "public" });
  const listedCoc = await scenario(host, "公开调查", { visibility: "public" });
  assert.equal(await observer.join(listed.id), true);
  assert.equal(await observer.join(listedCoc.id), true);
  const heard = JSON.stringify(observer.events);
  for (const room of [generic, coc]) {
    assert.ok(!heard.includes(room.id));
    assert.ok(!heard.includes(room.title));
  }
  assert.ok(heard.includes(listed.id));
  assert.ok(heard.includes(listedCoc.id));
});

test("邀请撤回、忽略、删好友再添加与屏蔽：旧邀请及预览不复活，房间码独立", options, async (t) => {
  const {
    account,
    friends,
    befriend,
    table,
    roomCode,
    invite,
    preview,
    post,
    get,
    social,
    data,
    rejected,
  } = await socialFixture(t);
  const host = await account("host", "gm");
  const player = await account("friend");
  const { id } = await table(host, "临时小队");
  const path = `/tables/${id}`;
  const { code } = data(await roomCode(host, id));
  const byCode = data(await preview(player, { code }));
  await befriend(host, player);
  for (const action of ["withdraw", "ignore", "remove", "block"]) {
    data(await invite(host, id, player));
    const [{ id: invitationId }] = (await social(player)).received;
    const { admission } = data(await preview(player, { invitationId }));
    if (action === "withdraw" || action === "ignore") {
      const actor = action === "withdraw" ? host : player;
      data(await post(actor, `/table-invitations/${invitationId}/dismiss`, {}));
    } else {
      data(await friends(player, { action, userId: host.id }));
      assert.deepEqual((await social(host)).friends, []);
      if (action === "block") {
        assert.deepEqual((await social(player)).blocked, [person(host)]);
        rejected(
          await friends(host, { action: "request", code: (await social(player)).code }),
          404,
        );
        data(await friends(player, { action: "unblock", userId: host.id }));
        assert.deepEqual((await social(player)).friends, []);
      }
      await befriend(host, player);
    }
    assert.deepEqual((await social(player)).received, []);
    assert.deepEqual((await social(host)).sent, []);
    rejected(await preview(player, { invitationId }), 404);
    rejected(await post(player, path + "/join", { admission }), 404);
  }
  data(await post(player, path + "/join", { admission: byCode.admission }));
  data(await friends(host, { action: "remove", userId: player.id }));
  assert.equal(data(await get(player, path)).access.member, true);
});

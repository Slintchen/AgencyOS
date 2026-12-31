import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { io, type Socket } from "socket.io-client";
import { createDiceChatModule } from "../../../examples/modules/dice-chat/index.js";
import { buildApp } from "../src/app.js";
import { coc7Module } from "../src/coc7/module.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
import { candidateFixture } from "./fixtures/music-candidate.js";

type Person = { id: string; displayName: string };
type Account = Person & { token: string };
type Room = { id: string; title: string; module: string; visibility: string };
type Invitation = { id: string; from: Person; to: Person; room: Room; expiresAt: string };
type Social = {
  code: string;
  accepting: boolean;
  friends: Person[];
  incoming: Person[];
  outgoing: Person[];
  blocked: Person[];
  received: Invitation[];
  sent: Invitation[];
  hosting: Room[];
};

export const person = ({ id, displayName }: Account): Person => ({ id, displayName });
export const ids = (items: { id: string }[]) => items.map((item) => item.id).sort();

export async function socialFixture(t: TestContext) {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "test";
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });
  const dbName = "triangle_social_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName,
    logger: false,
    tableMusicCandidate: candidateFixture().candidate,
    modules: [coc7Module],
    installed: [createDiceChatModule({ seats: 1 })],
  });
  const sockets: Socket[] = [];
  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    try {
      assert.equal(db.databaseName, dbName);
      assert.match(dbName, /^triangle_social_[a-f0-9]{32}$/);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  assert.equal(db.databaseName, dbName);

  const get = (who: Account, path: string, admission?: string) =>
    app.inject({
      method: "GET",
      url: "/api/v1" + path,
      headers: {
        authorization: `Bearer ${who.token}`,
        ...(admission && { "x-table-admission": admission }),
      },
    });
  const post = (who: Account | undefined, path: string, payload?: object) =>
    app.inject({
      method: "POST",
      url: "/api/v1" + path,
      headers: who ? { authorization: `Bearer ${who.token}` } : {},
      ...(payload && { payload }),
    });
  type Response = Awaited<ReturnType<typeof get>>;
  function data(response: Response, status = 200) {
    assert.equal(response.statusCode, status, response.body);
    return response.json().data;
  }
  function rejected(response: Response, status: number, code?: string) {
    assert.equal(response.statusCode, status, response.body);
    const error = response.json().error;
    assert.ok(error?.code, response.body);
    if (code) assert.equal(error.code, code, response.body);
    return error;
  }

  // Seed only the account fixtures. All relationship, invitation and seat checks go through HTTP.
  const password = "social-test-password";
  const passwordHash = await hashPassword(password);
  async function account(name: string, role: UserDoc["role"] = "player", displayName = name) {
    const id = randomUUID();
    const email = `${name}@social.test`;
    await db.collection<UserDoc>("users").insertOne({
      _id: id,
      email,
      displayName,
      role,
      passwordHash,
      createdAt: new Date(),
    });
    const { token } = data(await post(undefined, "/auth/login", { email, password }));
    return { id, displayName, token } as Account;
  }
  const social = async (who: Account): Promise<Social> => data(await get(who, "/social"));
  const friends = (who: Account, action: object) => post(who, "/friends", action);
  async function befriend(a: Account, b: Account) {
    data(await friends(a, { action: "request", code: (await social(b)).code }));
    data(await friends(b, { action: "accept", userId: a.id }));
  }
  const invite = (host: Account, id: string, target: Account) =>
    post(host, `/tables/${id}/invitations`, { userId: target.id });
  const preview = (who: Account, source: { invitationId: string } | { code: string }) =>
    post(who, "/table-admissions/preview", source);
  const roomCode = (host: Account, id: string, action: "rotate" | "close" = "rotate") =>
    post(host, `/tables/${id}/invite-code`, { action });
  const table = async (host: Account, title: string, fields: object = {}) =>
    data(
      await post(host, "/tables", {
        module: "dice-chat",
        title,
        visibility: "unlisted",
        ...fields,
      }),
      201,
    );
  const scenario = async (host: Account, title: string, fields: object = {}) =>
    data(
      await post(host, "/coc7/scenarios", {
        title,
        visibility: "unlisted",
        capacity: 1,
        keeperNotes: "仅限守密人的真相",
        ...fields,
      }),
      201,
    );
  async function card(who: Account) {
    const batch = data(await post(who, "/coc7/generation-batches"), 201);
    return data(
      await post(who, "/coc7/characters", {
        batchId: batch.id,
        method: "random",
        profile: { name: `调查员${who.displayName}`, age: 30, occupationId: "occ-2" },
      }),
      201,
    );
  }

  let address: string | undefined;
  async function connect(who: Account) {
    address ??= await app.listen({ host: "127.0.0.1", port: 0 });
    const socket = io(address, {
      auth: { token: who.token },
      autoConnect: false,
      reconnection: false,
      transports: ["websocket"],
    });
    sockets.push(socket);
    const events: { event: string; payload: unknown }[] = [];
    socket.onAny((event, payload) => events.push({ event, payload }));
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
      socket.connect();
    });
    // Socket.IO delivers packets in order: the ack also fences earlier notices on this socket.
    const join = async (tableId: string): Promise<boolean> => {
      const ack = await socket.timeout(5000).emitWithAck("table:join", { tableId });
      return ack.ok;
    };
    return { events, join };
  }
  return {
    get,
    post,
    data,
    rejected,
    account,
    social,
    friends,
    befriend,
    invite,
    preview,
    roomCode,
    table,
    scenario,
    card,
    connect,
  };
}

import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { MongoServerError, type Collection, type Db, type Filter } from "mongodb";
import { z } from "zod";
import type { ModuleStorage } from "../sdk/index.js";
import { tokenHash, type AuthUser } from "./accounts.js";
import { ApiError } from "./errors.js";
import { createFriends } from "./friends.js";
import {
  admissionSource,
  codeAction,
  dismiss,
  friendAction,
  invitation,
} from "./social-contract.js";

type Invite = { id: string; from: string; target: string; generation: string; expiresAt: Date };
// Only these fields are read from the two authoritative room stores. Never project a room
// document directly into the response (including the host's copy of an invitation).
type RoomDoc = {
  _id: string;
  title: string;
  summary: string;
  visibility?: "public" | "unlisted";
  version: number;
  status: string;
  passwordHash?: string;
  _invites?: Invite[];
  _roomCode?: { digest: string; expiresAt: Date };
  module?: string;
  hostIds?: string[];
  participantIds?: string[];
  ruleSet?: string;
  allowMulticlass?: boolean;
  keeperId?: string;
  participants?: { userId: string }[];
  scheduledAt?: string;
  capacity?: number;
  pointBuy?: boolean;
  pointCap?: number | null;
  recommendation?: string;
};
const projection = {
  title: 1,
  summary: 1,
  visibility: 1,
  version: 1,
  status: 1,
  passwordHash: 1,
  _invites: 1,
  _roomCode: 1,
  module: 1,
  hostIds: 1,
  participantIds: 1,
  ruleSet: 1,
  allowMulticlass: 1,
  keeperId: 1,
  "participants.userId": 1,
  scheduledAt: 1,
  capacity: 1,
  pointBuy: 1,
  pointCap: 1,
  recommendation: 1,
};
type Store = { col: Collection<RoomDoc>; owner?: string };
type Room = { store: Store; doc: RoomDoc; module: string; hosts: string[]; players: string[] };
type Ticket = { _id: string; user: string; table: string; module: string; expiresAt: Date } & (
  { invite: string } | { digest: string }
);
const hour = 3600_000;
const expires = () => new Date(Date.now() + 24 * hour);
const missing = () => new ApiError(404, "SOCIAL_NOT_FOUND", "邀请无效或已过期。");
const conflict = () => new ApiError(409, "SOCIAL_CONFLICT", "招募状态已变化，请刷新后再试。");
const params = z.object({ id: z.uuid() });
const ok = { data: { ok: true } };
const member = (room: Room, id: string) => room.hosts.includes(id) || room.players.includes(id);
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function issueCode() {
  const text = Array.from(randomBytes(12), (byte) => alphabet[byte % 32]).join("");
  return `R-${text.slice(0, 4)}-${text.slice(4, 8)}-${text.slice(8)}`;
}
async function codeDigest(code: string) {
  const text = code.toUpperCase().replace(/[\s-]/g, "");
  if (!/^R[A-HJ-NP-Z2-9]{12}$/.test(text)) throw missing();
  const dir = join(homedir(), ".agencyos");
  const file = process.env.AGENCY_SOCIAL_KEY_FILE || join(dir, "social.key");
  if (!process.env.AGENCY_SOCIAL_KEY_FILE) await mkdir(dir, { recursive: true, mode: 0o700 });
  try {
    await writeFile(file, randomBytes(32), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const key = await readFile(file);
  if (key.length !== 32) throw new Error("Invalid room code key");
  return createHmac("sha256", key).update(text).digest("hex");
}
function describe({ doc, module, players }: Room, host = false) {
  return {
    id: doc._id,
    title: doc.title,
    module,
    visibility: doc.visibility ?? "public",
    ...(doc.ruleSet && { ruleSet: doc.ruleSet }),
    ...(doc.scheduledAt && { schedule: doc.scheduledAt }),
    ...(doc.capacity !== undefined && { slots: Math.max(0, doc.capacity - players.length) }),
    ...(host &&
      doc._roomCode &&
      +doc._roomCode.expiresAt > Date.now() && { expiresAt: doc._roomCode.expiresAt }),
  };
}

export async function registerSocial(
  app: FastifyInstance,
  db: Db,
  options: {
    investigation?: { id: string; storage: ModuleStorage; collection: string };
    ready: (module: string, own: boolean) => boolean;
    notify: (ids: string[]) => void;
  },
) {
  const stores: Store[] = [{ col: db.collection<RoomDoc>("genericTables") }];
  const own = options.investigation;
  if (own) stores.push({ owner: own.id, col: own.storage.collection<RoomDoc>(own.collection) });
  const tickets = db.collection<Ticket>("socialAdmissions");
  const limits = db.collection<{ _id: string; times: Date[]; expiresAt: Date }>("socialThrottles");
  await Promise.all([
    tickets.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    limits.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ...stores.flatMap(({ col }) => [
      col.createIndex({ "_roomCode.digest": 1 }, { unique: true, sparse: true }),
      col.createIndex({ "_invites.id": 1 }, { sparse: true }),
      col.createIndex({ "_invites.target": 1 }, { sparse: true }),
    ]),
  ]);
  async function charge(_id: string, max: number, ms: number) {
    const now = new Date();
    try {
      await limits.updateOne(
        {
          _id,
          $or: [
            { [`times.${max - 1}`]: { $exists: false } },
            { "times.0": { $lte: new Date(+now - ms) } },
          ],
        },
        {
          $push: { times: { $each: [now], $sort: 1, $slice: -max } },
          $max: { expiresAt: new Date(+now + ms) },
        },
        { upsert: true },
      );
    } catch (error) {
      if (!(error instanceof MongoServerError && error.code === 11000)) throw error;
      throw new ApiError(429, "SOCIAL_LIMIT", "尝试次数过多，请稍后再试。");
    }
  }
  function room(store: Store, doc: RoomDoc): Room | null {
    const module = store.owner ?? doc.module;
    if (!module || !options.ready(module, !!store.owner)) return null;
    return {
      store,
      doc,
      module,
      hosts: store.owner ? [doc.keeperId!] : doc.hostIds!,
      players: store.owner ? doc.participants!.map((p) => p.userId) : doc.participantIds!,
    };
  }
  async function find(filter: Filter<RoomDoc>, recruiting = true) {
    const matches = await Promise.all(
      stores.map(async (store) => {
        const doc = await store.col.findOne(
          { ...filter, ...(recruiting && { status: "recruiting" }) },
          { projection },
        );
        return doc && room(store, doc);
      }),
    );
    const valid = matches.filter((r) => r !== null);
    return valid.length === 1 ? valid[0] : null;
  }
  const friends = await createFriends(db, {
    notify: options.notify,
    async share(user, peer, table) {
      const current = await find({ _id: table }, false);
      return !!current && member(current, user.id) && member(current, peer);
    },
    async revoke(a, b) {
      const pair = {
        $or: [
          { from: a, target: b },
          { from: b, target: a },
        ],
      };
      await Promise.all(
        stores.map(({ col }) =>
          col.updateMany(
            { _invites: { $elemMatch: pair } },
            { $pull: { _invites: pair }, $inc: { version: 1 } },
          ),
        ),
      );
    },
  });
  async function valid(current: Room, i: Invite) {
    return (
      +i.expiresAt > Date.now() &&
      current.hosts.includes(i.from) &&
      !member(current, i.target) &&
      (await friends.generation(i.from, i.target)) === i.generation
    );
  }
  async function state(user: AuthUser) {
    const profile = await friends.list(user);
    const hosting: ReturnType<typeof describe>[] = [];
    type Person = { id: string; displayName: string };
    const self = { id: user.id, displayName: user.displayName };
    const people = new Map(profile.friends.map((p) => [p.id, p]));
    people.set(user.id, self);
    const received: {
      id: string;
      room: ReturnType<typeof describe>;
      from: Person;
      to: Person;
      expiresAt: Date;
    }[] = [];
    const sent: typeof received = [];
    for (const store of stores) {
      const filter = {
        status: "recruiting",
        $or: [
          store.owner ? { keeperId: user.id } : { hostIds: user.id },
          { "_invites.target": user.id },
        ],
      };
      for await (const doc of store.col.find(filter, { projection })) {
        const current = room(store, doc);
        if (!current) continue;
        if (current.hosts.includes(user.id)) hosting.push(describe(current, true));
        for (const i of doc._invites ?? []) {
          if (i.target !== user.id && i.from !== user.id) continue;
          const from = people.get(i.from),
            to = people.get(i.target);
          if (from && to && (await valid(current, i)))
            (i.target === user.id ? received : sent).push({
              id: i.id,
              from,
              to,
              room: describe(current),
              expiresAt: i.expiresAt,
            });
        }
      }
    }
    return { ...profile, hosting, received, sent };
  }
  async function hosted(id: string, user: string) {
    const current = await find({ _id: id });
    if (!current?.hosts.includes(user)) throw missing();
    return current;
  }
  const guard = (doc: RoomDoc) => ({ _id: doc._id, status: "recruiting", version: doc.version });
  async function send(id: string, from: string, target: string) {
    for (let n = 0; n < 5; n++) {
      const current = await hosted(id, from);
      const { doc, store } = current;
      if (member(current, target)) throw conflict();
      const generation = await friends.generation(from, target);
      if (!generation) throw missing();
      const active = (doc._invites ?? []).filter((i) => +i.expiresAt > Date.now());
      if (active.some((i) => i.target === target && i.from === from && i.generation === generation))
        return;
      if (!n) await charge(`invite:${from}`, 30, hour);
      const items = active.filter((i) => i.target !== target);
      if (items.length >= 128) throw conflict();
      const item = { id: randomUUID(), target, from, generation, expiresAt: expires() };
      const result = await store.col.updateOne(guard(doc), {
        $set: { _invites: [...items, item] },
        $inc: { version: 1 },
      });
      if (!result.matchedCount) continue;
      // A deletion could have finished between the generation read and insertion.
      if ((await friends.generation(from, target)) !== generation) {
        await store.col.updateOne(
          { _id: id, "_invites.id": item.id },
          { $pull: { _invites: { id: item.id } }, $inc: { version: 1 } },
        );
        throw missing();
      }
      options.notify([from, target]);
      return;
    }
    throw conflict();
  }
  async function admission(user: string, table: string, token: string | undefined) {
    if (!token) return false;
    const ticket = await tickets.findOne({
      _id: tokenHash(token),
      user,
      table,
      expiresAt: { $gt: new Date() },
    });
    if (!ticket) return false;
    const current = await find({ _id: table });
    if (!current || current.module !== ticket.module || member(current, user)) return false;
    if ("invite" in ticket) {
      const i = current.doc._invites?.find((i) => i.id === ticket.invite && i.target === user);
      return !!i && valid(current, i);
    }
    const code = current.doc._roomCode;
    return (
      current.doc.visibility === "unlisted" &&
      code?.digest === ticket.digest &&
      +code.expiresAt > Date.now()
    );
  }
  app.get("/api/v1/social", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return { data: await state(req.user) };
  });
  app.post("/api/v1/friends", async (req) => {
    await friends.act(req.user, friendAction.parse(req.body));
    return ok;
  });
  app.post("/api/v1/tables/:id/invitations", async (req) => {
    await send(params.parse(req.params).id, req.user.id, invitation.parse(req.body).userId);
    return ok;
  });
  app.post("/api/v1/table-invitations/:id/dismiss", async (req) => {
    dismiss.parse(req.body ?? {});
    const { id } = params.parse(req.params);
    const current = await find({ "_invites.id": id });
    const item = current?.doc._invites?.find((i) => i.id === id);
    if (!current || !item || ![item.target, item.from].includes(req.user.id)) throw missing();
    await current.store.col.updateOne(
      { _id: current.doc._id, "_invites.id": id },
      { $pull: { _invites: { id } }, $inc: { version: 1 } },
    );
    options.notify([item.from, item.target]);
    return ok;
  });
  app.post("/api/v1/tables/:id/invite-code", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const { action } = codeAction.parse(req.body);
    const { store, doc } = await hosted(params.parse(req.params).id, req.user.id);
    if (doc.visibility !== "unlisted")
      throw new ApiError(400, "SOCIAL_INVALID", "只有非公开桌可以生成房间邀请码。");
    const code = issueCode(),
      expiresAt = expires();
    const result = await store.col.updateOne(guard(doc), {
      ...(action === "close"
        ? { $unset: { _roomCode: "" as const } }
        : { $set: { _roomCode: { digest: await codeDigest(code), expiresAt } } }),
      $inc: { version: 1 },
    });
    if (!result.matchedCount) throw conflict();
    options.notify([req.user.id]);
    return { data: action === "close" ? {} : { code, expiresAt } };
  });
  app.post("/api/v1/table-admissions/preview", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const source = admissionSource.parse(req.body),
      user = req.user.id;
    await charge(`preview:${user}`, 20, 60_000);
    await charge(`ip:${tokenHash(req.ip)}`, 100, 60_000);
    const digest = "code" in source ? await codeDigest(source.code) : undefined;
    const current = await find(
      "invitationId" in source
        ? { "_invites.id": source.invitationId }
        : { "_roomCode.digest": digest, visibility: "unlisted" },
    );
    if (!current || member(current, user)) throw missing();
    const { doc, module } = current;
    const item =
      "invitationId" in source
        ? doc._invites?.find((i) => i.id === source.invitationId && i.target === user)
        : undefined;
    if (!digest && (!item || !(await valid(current, item)))) throw missing();
    const end = item?.expiresAt ?? doc._roomCode?.expiresAt;
    if (!end || +end <= Date.now()) throw missing();
    const expiresAt = new Date(Math.min(+end, Date.now() + 600_000));
    const admission = randomBytes(32).toString("base64url");
    await tickets.insertOne({
      _id: tokenHash(admission),
      user,
      table: doc._id,
      module,
      expiresAt,
      ...(item ? { invite: item.id } : { digest: digest! }),
    });
    return {
      data: {
        room: describe(current),
        summary: doc.summary,
        private: !!doc.passwordHash,
        expiresAt,
        admission,
        ...(current.store.owner
          ? { pointBuy: doc.pointBuy, pointCap: doc.pointCap, recommendation: doc.recommendation }
          : { allowMulticlass: doc.allowMulticlass }),
      },
    };
  });
  return admission;
}

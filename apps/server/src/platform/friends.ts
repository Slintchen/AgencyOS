import { randomBytes, randomUUID } from "node:crypto";
import { MongoServerError, type Db } from "mongodb";
import type { AuthUser, UserDoc } from "./accounts.js";
import { ApiError } from "./errors.js";
import type { FriendAction } from "./social-contract.js";

type Profile = { _id: string; code: string; accepting: boolean };
type Person = { id: string; displayName: string };
type Bucket = { _id: string; times: Date[]; expiresAt: Date };
type Pair = {
  _id: string;
  members: string[];
  revision: string;
  requestedBy: string | null;
  generation: string | null;
  blockedBy: string[];
  cooldowns: { sender: string; until: Date }[];
  revoking: { actor: string; action: "block" | "remove"; leaseUntil: Date } | null;
  expiresAt?: Date;
};
const hour = 3_600_000;
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function friendCode() {
  const text = Array.from(randomBytes(8), (byte) => alphabet[byte % alphabet.length]).join("");
  return `F-${text.slice(0, 4)}-${text.slice(4)}`;
}
const pairId = (a: string, b: string) => JSON.stringify([a, b].sort());
const duplicate = (e: unknown) => e instanceof MongoServerError && e.code === 11000;
const missing = () => new ApiError(404, "SOCIAL_NOT_FOUND", "未找到该好友或申请。");
const conflict = () => new ApiError(409, "SOCIAL_CONFLICT", "好友状态已变更，请刷新后重试。");

export async function createFriends(
  db: Db,
  options: {
    share: (user: AuthUser, peerId: string, tableId: string) => Promise<boolean>;
    revoke: (a: string, b: string) => Promise<void>;
    notify: (ids: string[]) => void;
  },
) {
  const users = db.collection<UserDoc>("users");
  const profiles = db.collection<Profile>("socialProfiles");
  const pairs = db.collection<Pair>("socialFriends");
  const limits = db.collection<Bucket>("socialLimits");
  await Promise.all([
    profiles.createIndex({ code: 1 }, { unique: true }),
    pairs.createIndex({ members: 1 }),
    pairs.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    limits.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]);

  async function profile(id: string, rotate = false): Promise<Profile> {
    if (!rotate) {
      const current = await profiles.findOne({ _id: id });
      if (current) return current;
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = friendCode();
      try {
        const result = await profiles.findOneAndUpdate(
          { _id: id },
          rotate
            ? { $set: { code }, $setOnInsert: { accepting: true } }
            : { $setOnInsert: { code, accepting: true } },
          { upsert: true, returnDocument: "after" },
        );
        if (result) return result;
      } catch (e) {
        // Concurrent first use or a collision on the unique code index.
        if (!duplicate(e)) throw e;
      }
    }
    throw conflict();
  }

  // Charge attempts before lookup, including unknown codes and invalid seat claims.
  async function takeRequest(id: string) {
    const _id = `friend:${id}`;
    const now = new Date();
    const expiresAt = new Date(+now + hour);
    try {
      await limits.updateOne({ _id }, { $setOnInsert: { times: [], expiresAt } }, { upsert: true });
    } catch (e) {
      if (!duplicate(e)) throw e;
    }
    // Keep the ten latest events. If full, the oldest must have left the rolling window.
    const result = await limits.updateOne(
      {
        _id,
        $or: [{ "times.9": { $exists: false } }, { "times.0": { $lte: new Date(+now - hour) } }],
      },
      { $push: { times: { $each: [now], $sort: 1, $slice: -10 } }, $max: { expiresAt } },
    );
    if (!result.matchedCount)
      throw new ApiError(429, "SOCIAL_LIMIT", "每小时最多申请 10 次，请稍后再试。");
  }

  async function list(user: AuthUser) {
    const [self, rows] = await Promise.all([
      profile(user.id),
      pairs
        .find({
          members: user.id,
          $or: [
            { generation: { $ne: null } },
            { requestedBy: { $ne: null } },
            { blockedBy: user.id },
          ],
        })
        .toArray(),
    ]);
    const people = new Map<string, Person[]>();
    const friends: Person[] = [],
      incoming: Person[] = [],
      outgoing: Person[] = [],
      blocked: Person[] = [];
    for (const row of rows) {
      const peer = row.members.find((id) => id !== user.id)!;
      if (row.blockedBy.includes(user.id)) people.set(peer, blocked);
      else if (row.generation) people.set(peer, friends);
      else if (row.requestedBy) people.set(peer, row.requestedBy === user.id ? outgoing : incoming);
    }
    if (people.size) {
      const usersById = users.find(
        { _id: { $in: [...people.keys()] } },
        { projection: { _id: 1, displayName: 1 } },
      );
      for await (const { _id: id, displayName } of usersById)
        people.get(id)!.push({ id, displayName });
    }
    return { code: self.code, accepting: self.accepting, friends, incoming, outgoing, blocked };
  }

  async function generation(a: string, b: string): Promise<string | null> {
    const row = await pairs.findOne({ _id: pairId(a, b) }, { projection: { generation: 1 } });
    return row?.generation ?? null;
  }

  // One document per unordered pair. CAS prevents stale accepts, unblocks or retries
  // from overwriting a newer relationship. TTL only collects otherwise empty records.
  async function save(row: Pair) {
    const before = { _id: row._id, revision: row.revision };
    row.revision = randomUUID();
    row.cooldowns = row.cooldowns.filter(({ until }) => +until > Date.now());
    if (!row.requestedBy && !row.generation && !row.blockedBy.length && !row.revoking)
      row.expiresAt = new Date(Math.max(Date.now(), ...row.cooldowns.map(({ until }) => +until)));
    else delete row.expiresAt;
    if (before.revision) {
      if (!(await pairs.replaceOne(before, row)).matchedCount) throw conflict();
    } else {
      try {
        await pairs.insertOne(row);
      } catch (e) {
        if (!duplicate(e)) throw e;
        throw conflict();
      }
    }
  }

  async function request(
    user: AuthUser,
    body: Extract<FriendAction, { action: "request" | "requestSeat" }>,
  ) {
    await takeRequest(user.id);
    let peer: string;
    if (body.action === "request") {
      const text = body.code.replace(/[\s-]/g, "").toUpperCase();
      if (!/^F[A-HJ-NP-Z2-9]{8}$/.test(text))
        throw new ApiError(400, "SOCIAL_INVALID", "请填写正确的好友码。");
      const target = await profiles.findOne({ code: `F-${text.slice(1, 5)}-${text.slice(5)}` });
      if (!target?.accepting) throw missing();
      peer = target._id;
    } else {
      peer = body.userId;
      if (!(await options.share(user, peer, body.tableId))) throw missing();
      if ((await profiles.findOne({ _id: peer }))?.accepting === false) throw missing();
    }
    if (user.id === peer) throw new ApiError(400, "SOCIAL_INVALID", "不能添加自己为好友。");
    if (!(await users.findOne({ _id: peer }, { projection: { _id: 1 } }))) throw missing();
    const _id = pairId(user.id, peer);
    const row: Pair = (await pairs.findOne({ _id })) ?? {
      _id,
      members: [user.id, peer].sort(),
      revision: "",
      requestedBy: null,
      generation: null,
      blockedBy: [],
      cooldowns: [],
      revoking: null,
    };
    if (row.blockedBy.length || row.revoking) throw missing();
    if (row.generation) throw conflict();
    if (row.requestedBy === peer)
      throw new ApiError(409, "SOCIAL_CONFLICT", "对方已申请，请在好友申请中处理。");
    if (row.requestedBy) throw conflict();
    if (row.cooldowns.some(({ sender, until }) => sender === user.id && +until > Date.now()))
      throw new ApiError(429, "SOCIAL_LIMIT", "暂时无法重复申请，请稍后再试。");
    row.requestedBy = user.id;
    await save(row);
    options.notify(row.members);
  }

  async function act(user: AuthUser, body: FriendAction): Promise<void> {
    const id = user.id;
    switch (body.action) {
      case "rotate":
        await profile(id, true);
        options.notify([id]);
        return;
      case "settings":
        await profile(id);
        await profiles.updateOne({ _id: id }, { $set: { accepting: body.accepting } });
        options.notify([id]);
        return;
      case "request":
      case "requestSeat":
        return request(user, body);
    }
    const peer = body.userId;
    const row = await pairs.findOne({ _id: pairId(id, peer) });
    if (!row) throw missing();
    const pending = row.revoking;
    if (
      pending &&
      (pending.actor !== id || pending.action !== body.action || +pending.leaseUntil > Date.now())
    )
      throw conflict();
    switch (body.action) {
      case "accept":
      case "ignore":
        if (row.requestedBy !== peer) throw missing();
        row.requestedBy = null;
        if (body.action === "accept") row.generation = randomUUID();
        else row.cooldowns.push({ sender: peer, until: new Date(Date.now() + 24 * hour) });
        break;
      case "withdraw":
        if (row.requestedBy !== id) throw missing();
        row.requestedBy = null;
        break;
      case "unblock":
        if (!row.blockedBy.includes(id)) throw missing();
        row.blockedBy = row.blockedBy.filter((actor) => actor !== id);
        break;
      case "remove":
      case "block": {
        if (!pending && !row.generation) {
          if (body.action === "remove" || (!row.requestedBy && !row.blockedBy.length))
            throw missing();
          if (row.blockedBy.includes(id)) return;
        }
        // Freeze first. While revocation is in progress no request can create a new
        // generation. A failed delivery can be retried, even after a process crash.
        row.requestedBy = null;
        row.generation = null;
        if (body.action === "block" && !row.blockedBy.includes(id)) row.blockedBy.push(id);
        row.revoking = {
          actor: id,
          action: body.action,
          leaseUntil: new Date(Date.now() + 60_000),
        };
        await save(row);
        try {
          await options.revoke(id, peer);
        } catch {
          row.revoking.leaseUntil = new Date(0);
          await save(row);
          throw new ApiError(409, "SOCIAL_CONFLICT", "邀请撤销尚未完成，请重试本次操作。");
        }
        row.revoking = null;
        break;
      }
    }
    await save(row);
    options.notify(body.action === "block" || body.action === "unblock" ? [id] : row.members);
  }

  return { list, act, generation };
}

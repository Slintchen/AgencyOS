import { randomUUID, createHash } from "node:crypto";
import { MongoServerError, type Db } from "mongodb";
import { ApiError } from "./errors.js";

const minute = 60_000,
  hour = 60 * minute,
  day = 24 * hour;
export const resendSeconds = 60,
  dailyLimit = 500;
type Kind = "sent" | "failed" | "limited" | "registered";
type Bucket = { _id: string; expiresAt: Date; times?: Date[]; owner?: string };
const collision = (e: unknown) => e instanceof MongoServerError && e.code === 11000;

// A bounded rolling window per key. Competing upserts that no longer qualify hit the
// unique _id, rather than admitting an extra request. TTL is only housekeeping.
export async function registrationLimits(db: Db) {
  const limits = db.collection<Bucket>("registrationLimits");
  const events = db.collection<{ kind: Kind; at: Date }>("registrationEvents");
  await Promise.all([
    limits.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    events.createIndex({ at: 1 }, { expireAfterSeconds: (30 * day) / 1000 }),
    events.createIndex({ kind: 1, at: -1 }),
  ]);
  // Telemetry must never turn an already committed signup into an apparent failure.
  const record = async (kind: Kind) => {
    await events.insertOne({ kind, at: new Date() }).catch(() => undefined);
  };
  const limited = async (): Promise<never> => {
    await record("limited");
    throw new ApiError(429, "REGISTRATION_RATE_LIMIT", "请求过于频繁，请稍后再试。");
  };
  async function take(key: string, windows: [number, number][]) {
    const now = new Date();
    const longest = Math.max(...windows.map(([ms]) => ms));
    const recent = (ms: number) => ({
      $filter: {
        input: { $ifNull: ["$times", []] },
        as: "t",
        cond: { $gt: ["$$t", new Date(+now - ms)] },
      },
    });
    const id = createHash("sha256").update(key).digest("hex");
    // $expr isn't supported on upsert. Create the empty bucket separately.
    try {
      await limits.updateOne(
        { _id: id },
        { $setOnInsert: { expiresAt: new Date(+now + longest), times: [] } },
        { upsert: true },
      );
    } catch (e) {
      if (!collision(e)) throw e;
    }
    const result = await limits.updateOne(
      { _id: id, $expr: { $and: windows.map(([ms, n]) => ({ $lt: [{ $size: recent(ms) }, n] })) } },
      [
        {
          $set: {
            times: { $concatArrays: [recent(longest), [now]] },
            expiresAt: new Date(+now + longest),
          },
        },
      ],
    );
    if (!result.matchedCount) await limited();
  }
  async function claim() {
    const owner = randomUUID();
    for (const slot of [0, 1]) {
      const _id = `delivery:${slot}`;
      try {
        await limits.updateOne(
          { _id, expiresAt: { $lte: new Date() } },
          { $set: { owner, expiresAt: new Date(Date.now() + 120_000) } },
          { upsert: true },
        );
        return async () => {
          await limits.deleteOne({ _id, owner });
        };
      } catch (e) {
        if (!collision(e)) throw e;
      }
    }
    return limited();
  }
  return {
    record,
    signup: (ip: string) =>
      take(`signup:${ip}`, [
        [hour, 10],
        [day, 30],
      ]),
    request: (ip: string) =>
      take(`request:${ip}`, [
        [minute, 5],
        [hour, 30],
      ]),
    async deliver(id: string, send: () => Promise<void>) {
      const release = await claim();
      try {
        await take(`mail:${id}`, [
          [resendSeconds * 1000, 1],
          [hour, 5],
          [day, 10],
        ]);
        await take("global", [
          [minute, 15],
          [hour, 150],
          [day, dailyLimit],
        ]);
        await send();
      } finally {
        await release();
      }
    },
    async stats() {
      // Shanghai calendar day for the dashboard; enforcement is rolling, not midnight-reset.
      const since = new Date(Math.floor((Date.now() + 8 * hour) / day) * day - 8 * hour);
      const count = (kind: Kind) => events.countDocuments({ kind, at: { $gte: since } });
      const [sentToday, registeredToday, limitedToday, failedToday, last] = await Promise.all([
        count("sent"),
        count("registered"),
        count("limited"),
        count("failed"),
        events.findOne({ kind: { $in: ["sent", "failed"] } }, { sort: { at: -1 } }),
      ]);
      return {
        sentToday,
        registeredToday,
        limitedToday,
        failedToday,
        dailyLimit,
        lastDelivery: last?.kind ?? null,
        lastDeliveryAt: last?.at.toISOString() ?? null,
      };
    },
  };
}

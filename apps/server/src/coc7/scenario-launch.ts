import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { MongoServerError, type Collection } from "mongodb";
import type { z } from "zod";
import {
  ApiError,
  hashPassword,
  verifyPassword,
  type AuthUser,
  type ScenarioProgress,
} from "../sdk/index.js";
import type { Coc7Context, Scenario } from "./api.js";
import type { cocRequestSchemas } from "./request-schemas.js";

type Input = z.infer<(typeof cocRequestSchemas)["POST /coc7/scenarios"]>;
type Schedule = Pick<Scenario, "startMode" | "scheduledAt" | "scheduledFor">;

// A permanent operation -> table mapping. Only the writer lease expires, never the
// table id: a pending grant and a late insert may both still name it after a restart.
// The original password verifier must survive later edits to the room's password.
type Launch = {
  _id: string;
  tableId: string;
  requestHash: string;
  passwordHash?: string;
  attempt: string;
  leaseUntil: Date;
};

const busy = () => new ApiError(409, "COC_BUSY", "调查正在创建，请稍后用原请求重试。");
const lease = () => new Date(Date.now() + 30_000);

export function createScenarioLauncher(ctx: Coc7Context, scenarios: Collection<Scenario>) {
  const launches = ctx.storage.collection<Launch>("coc7ScenarioLaunches");
  return async (user: AuthUser, input: Input, schedule: Schedule) => {
    const { operationId, scenarioReleaseId, password, visibility = "public", ...fields } = input;
    const initial = async () => {
      if (!scenarioReleaseId) return;
      if (!ctx.studio) throw new ApiError(409, "STUDIO_MODULE", "该模块未启用剧本工作室。");
      return ctx.studio.initial(user, scenarioReleaseId);
    };
    const stored = (tableId: string) => scenarios.findOne({ _id: tableId, createdBy: user.id });
    async function write(tableId: string, passwordHash?: string, cursor?: ScenarioProgress) {
      const scenario: Scenario = {
        _id: tableId,
        ...fields,
        visibility,
        ...schedule,
        pointCap: fields.pointBuy ? fields.pointCap : null,
        keeperId: user.id,
        keeperName: user.displayName,
        createdBy: user.id,
        ...(passwordHash && { passwordHash }),
        ...(cursor && { _studio: cursor }),
        status: "recruiting",
        participants: [],
        version: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      let inserted = false;
      const started = await ctx.grants.startTable(
        user,
        "coc7",
        tableId,
        async () => {
          await scenarios.insertOne(scenario);
          inserted = true;
        },
        async () => !!(await stored(tableId)),
      );
      if (!started)
        throw new ApiError(403, "COC_KEEPER", "当前账号不能发布剧本，请联系平台 GM 核对开桌权限。");
      if (inserted) return { scenario, created: true };
      // startTable can confirm an insert whose acknowledgement was lost.
      const saved = await stored(tableId);
      if (!saved) throw busy();
      // A legacy request has no operation to replay: preserve its original 201.
      return { scenario: saved, created: !operationId };
    }

    // Binding requires an operation id at the request boundary. Keep the old free
    // launch path independent of Studio, its availability and the operation journal.
    if (!operationId)
      return write(randomUUID(), password ? await hashPassword(password) : undefined);

    const _id = `${user.id}:${operationId.toLowerCase()}`;
    // Explicit public and legacy requests must replay the same pre-visibility receipt.
    const requestHash = createHash("sha256")
      .update(
        JSON.stringify({
          ...fields,
          scenarioReleaseId,
          private: !!password,
          ...(visibility === "unlisted" && { visibility }),
        }),
      )
      .digest("hex");
    const attempt = randomUUID();
    let held = await launches.findOne({ _id });
    let fresh = false;
    let cursor: ScenarioProgress | undefined;
    if (!held) {
      cursor = await initial();
      const claim: Launch = {
        _id,
        tableId: randomUUID(),
        requestHash,
        attempt,
        ...(password && { passwordHash: await hashPassword(password) }),
        leaseUntil: lease(),
      };
      try {
        await launches.insertOne(claim);
        fresh = true;
        held = claim;
      } catch (error) {
        if (!(error instanceof MongoServerError && error.code === 11000)) throw error;
        held = await launches.findOne({ _id });
      }
    }
    if (!held) throw busy();
    const { tableId, passwordHash } = held;
    if (!fresh) {
      if (
        held.requestHash !== requestHash ||
        (passwordHash ? !password || !(await verifyPassword(password, passwordHash)) : !!password)
      )
        throw new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号已用于其他请求。");

      // A committed replay precedes *both* release revalidation and grant checks.
      // Wait briefly for a concurrent issuer, or adopt its exact table id after a crash.
      for (let step = 0; ; step++) {
        const prior = await stored(tableId);
        if (prior) return { scenario: prior, created: false };
        if (step === 40) throw busy();
        if (held.leaseUntil.getTime() <= Date.now()) {
          const taken = await launches.updateOne(
            { _id, tableId, attempt: held.attempt, leaseUntil: { $lte: new Date() } },
            { $set: { attempt, leaseUntil: lease() } },
          );
          if (taken.matchedCount) break;
        }
        await delay(50);
        held = await launches.findOne({ _id, tableId });
        if (!held) throw busy();
      }
    }
    const owner = { _id, tableId, attempt };
    try {
      if (!fresh) {
        const prior = await stored(tableId);
        if (prior) return { scenario: prior, created: false };
        cursor = await initial();
      }
      return await write(tableId, passwordHash, cursor);
    } catch (error) {
      // Even a writer with an expired lease can finish. Its table, never our
      // uncommitted draft, is the answer. Do not release an uncertain reservation.
      const saved = await stored(tableId).catch(() => null);
      if (saved) return { scenario: saved, created: false };
      if (fresh && error instanceof ApiError && error.code === "COC_KEEPER")
        await launches.deleteOne(owner).catch(() => {});
      else await launches.updateOne(owner, { $set: { leaseUntil: new Date(0) } }).catch(() => {});
      throw error;
    }
  };
}

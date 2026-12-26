import { createHash, randomUUID } from "node:crypto";
import { ApiError, type DiceRollDoc, type ModuleStorage } from "../sdk/index.js";
import type { Card, Scenario } from "./api.js";
import type { MythosResult, MythosSecret, MythosSheet } from "./mythos-schema.js";
import type { Npc } from "./npc-api.js";

export type CardResult = { card: MythosSheet; result?: MythosResult };
export type NpcResult = {
  npcId: string;
  version: number;
  hp: number;
  mp: number;
  san: number;
  sanLoss: number;
  effective: true;
};
type Journal<T> = {
  _mythosReceipts?: Record<string, { fingerprint: string; result: T }>;
};
type Rolls = { _pendingDice?: DiceRollDoc[] };
export type Library = Card & Rolls & Journal<CardResult> & { _mythosRemoved?: string[] };
type Table = Scenario & Journal<MythosSecret> & { _mythosBusy?: string };
type Battle = {
  _id: string;
  scenarioId: string;
  status: string;
  activeActorKeys: string[];
  effects: { actorId: string }[];
  actors: { id: string; key: string; kind: "npc" | "investigator"; hp: number; wound: number }[];
  _mythosActor?: string;
  _mythosBusy?: string;
  _mythosEpoch?: number;
};

export function invalid(message: string): never {
  throw new ApiError(400, "COC_MYTHOS_INPUT", message);
}
export function forbidden(): never {
  throw new ApiError(403, "COC_MYTHOS_FORBIDDEN", "仅限本桌守密人或获准的调查员本人。");
}
export function missing(): never {
  throw new ApiError(404, "COC_MYTHOS_NOT_FOUND", "未找到对应的剧本、角色或条目。");
}
export function stale(message = "角色或场次状态已变化，请刷新后重新核对。"): never {
  throw new ApiError(409, "COC_MYTHOS_CONFLICT", message);
}
function conflict(): never {
  throw new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号已用于其他请求。");
}

export function mythosStore(storage: ModuleStorage) {
  const cards = storage.collection<Library>("coc7Characters");
  const npcs = storage.collection<Npc & Rolls & Journal<NpcResult>>("coc7Npcs");
  const tables = storage.collection<Table>("coc7Scenarios");
  const battles = storage.collection<Battle>("coc7Combats");
  const bindings = storage.collection<{ _id: string; fingerprint: string }>("coc7MythosOperations");
  const running = new Map<string, Promise<unknown>>();

  // The binding prevents an operation from moving to a different actor, action or table.
  // Only the subject's atomic receipt proves a charge. A lost response replays that projection,
  // not whatever the investigator's resources or keeper notes happen to be now.
  function operation(
    scope: string,
    actorId: string,
    action: string,
    body: { operationId: string },
  ) {
    const id = body.operationId;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([scope, actorId, action, body]))
      .digest("hex");
    const key = `_mythosReceipts.${id}`;
    async function bind() {
      const stored = await bindings.findOneAndUpdate(
        { _id: id },
        { $setOnInsert: { fingerprint } },
        { upsert: true, returnDocument: "after" },
      );
      if (stored?.fingerprint !== fingerprint) conflict();
    }
    function replay<T>(subject: Journal<T> | null) {
      const saved = subject?._mythosReceipts?.[id];
      if (saved && saved.fingerprint !== fingerprint) conflict();
      return saved?.result;
    }
    // Racing retries must re-read the receipt under their own authorization, not inherit a
    // response from the first caller. Serialize only identical commands, never unrelated cards.
    async function run<T>(write: () => Promise<T>): Promise<T> {
      const prior = running.get(fingerprint);
      const pending = (prior ?? Promise.resolve()).then(write, write);
      running.set(fingerprint, pending);
      try {
        return await pending;
      } finally {
        if (running.get(fingerprint) === pending) running.delete(fingerprint);
      }
    }
    return { bind, replay, run, key, fingerprint };
  }

  async function withTable<T>(s: Scenario, write: () => Promise<T>) {
    const token = randomUUID();
    const held = await tables.updateOne(
      {
        _id: s._id,
        keeperId: s.keeperId,
        status: "active",
        _mythosBusy: { $exists: false },
        _chaseEffect: { $exists: false },
        _suggestionBusy: { $exists: false },
        "_combat.draft": { $exists: false },
      },
      { $set: { _mythosBusy: token }, $inc: { _recoveryEpoch: 1 } },
    );
    if (!held.matchedCount) stale();
    try {
      return await write();
    } finally {
      await tables.updateOne({ _id: s._id, _mythosBusy: token }, { $unset: { _mythosBusy: "" } });
    }
  }

  async function releaseBattle(battle: Battle) {
    const actor = battle.actors?.find((item) => item.key === battle._mythosActor);
    const hp =
      actor &&
      (actor.kind === "npc"
        ? (
            await npcs.findOne(
              { _id: actor.id, scenarioId: battle.scenarioId },
              { projection: { hp: 1 } },
            )
          )?.hp
        : (await cards.findOne({ _id: actor.id }, { projection: { "resources.hp": 1 } }))?.resources
            .hp);
    const sync = actor && hp !== undefined && hp !== actor.hp;
    await battles.updateOne(
      { _id: battle._id, _mythosBusy: battle._mythosBusy },
      {
        $unset: { _mythosBusy: "", _mythosActor: "" },
        $inc: { _mythosEpoch: 1, ...(sync && hp < actor.hp && { "actors.$[actor].wound": 1 }) },
        ...(sync && { $set: { "actors.$[actor].hp": hp } }),
      },
      sync ? { arrayFilters: [{ "actor.key": actor.key }] } : {},
    );
  }

  // Combat applies some rulings as absolute HP, not deltas. Wait for outstanding effects
  // and invalidate any step drafted before or during the charge, without ending the battle.
  async function withHealth<T>(
    s: Scenario,
    kind: "npc" | "investigator",
    id: string,
    write: () => Promise<T>,
  ) {
    const actor = `${kind}:${id}`;
    const battle = await battles.findOne(
      { $or: [{ status: "active", activeActorKeys: actor }, { "effects.actorId": id }] },
      { projection: { _id: 1 } },
    );
    if (!battle) return write();
    const token = randomUUID();
    const lock = await battles.findOneAndUpdate(
      {
        _id: battle._id,
        scenarioId: s._id,
        status: "active",
        activeActorKeys: actor,
        effects: { $size: 0 },
        _luckReservation: { $exists: false },
        _mythosBusy: { $exists: false },
      },
      { $set: { _mythosBusy: token, _mythosActor: actor }, $inc: { _mythosEpoch: 1 } },
      { returnDocument: "after" },
    );
    if (!lock) stale("角色正在其他场次战斗或有待结算效果，请稍后重试。");
    try {
      return await write();
    } finally {
      await releaseBattle(lock);
    }
  }

  // No deferred charge lives in a reservation. On restart a committed subject already has its
  // receipt and dice outbox; an uncommitted command still needs an explicit retry.
  async function recover() {
    for await (const battle of battles.find({ _mythosBusy: { $exists: true } }))
      await releaseBattle(battle);
    await tables.updateMany({ _mythosBusy: { $exists: true } }, { $unset: { _mythosBusy: "" } });
  }
  return { cards, npcs, tables, operation, withTable, withHealth, recover };
}
export type MythosStore = ReturnType<typeof mythosStore>;

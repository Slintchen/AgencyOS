import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import {
  ApiError,
  fields,
  pick,
  project,
  type AutoCombat,
  type NpcLineCue,
  type DiceBatch,
  type DiceRollDoc,
  type Fields,
  type ModuleStorage,
} from "../sdk/index.js";
import { eligible, lowHealth, endReason, decideCocTurn } from "./auto-combat.js";
import {
  combatError as bad,
  buildPenalty,
  damageExpression,
  fireModes,
  firePlan,
  intentions,
  manualResponse,
  parseBuild,
  tacticalNote,
  volleyResult,
  type AttackDeclaration,
} from "./combat-advanced.js";
import { rollFields } from "./views.js";
import type { Card, Scenario } from "./api.js";
import type { PlayAccess } from "./play.js";
import type { ScenarioCombatLifecycle } from "./scenario-combat.js";
import { derived, fullSkills, type Stats } from "./rules.js";
import { damage, percentile, type CocRollContext } from "./rolls.js";
import { normalizedSheet, equippedWeapons } from "./sheet.js";
import {
  weaponRules,
  canFightBack,
  combatStartSchema,
  combatCommandSchema,
  orderActors,
  currentActor,
  advance,
  calculateHit,
  damageMode,
  type CombatActor,
  type CombatCommand,
  type CombatWeapon,
  type CombatState,
  type CombatRoll,
} from "./combat-rules.js";
const fingerprint = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const modeNames = { auto: "NPC 自律", manual: "半自动（KP 接管）", narrative: "纯口胡" };
// What a combat view hands out of the stored combat state; operations, effects, the outbox and
// anything added later stay inside.
const actorFields = [
  "key",
  "kind",
  "id",
  "ownerId",
  "name",
  "side",
  "dex",
  "hp",
  "hpMax",
  "armor",
  "weapon",
  "readyFirearm",
  "initiative",
  "attacks",
  "used",
  "defenses",
  "skipAttack",
  "condition",
  "major",
  "wound",
  "aidWound",
  "defense",
  "tie",
] as const;
const weaponFields = fields(
  "slot",
  "name",
  "skill",
  "damage",
  "firearm",
  "manualOnly",
  "manualReason",
  "capacities",
  "segments",
  "ranges",
  "rate",
  "volleyOnly",
  "projectile",
  "impale",
  "capacity",
  "rounds",
  "reserve",
  "malfunction",
  "key",
  "jammed",
);
const openingFields = fields("attacker", "target", "awareness", "advantage");
/** An actor as a combat view shows it; `sheet` adds what only its keeper and owner read. */
function actorView(a: CombatActor, sheet: boolean) {
  return {
    ...pick(a, actorFields),
    ...(sheet
      ? {
          ...pick(a, ["con", "db", "build", "dodge", "aid", "medicine"]),
          weapons: project(a.weapons, weaponFields),
        }
      : {}),
  };
}
const pendingFields: Fields = {
  ...fields(
    "id",
    "attacker",
    "target",
    "weapon",
    "firearm",
    "range",
    "bonus",
    "phase",
    "defense",
    "attackMessageId",
    "defenseMessageId",
    "confirmed",
    "automatic",
    "intent",
    "reason",
    "segment",
    "tactics",
    "fireMode",
    "progressive",
    "shots",
    "groupSize",
    "groupIndex",
    "fired",
  ),
  attackRoll: rollFields,
  defenseRoll: rollFields,
};
export async function registerCombat(
  app: FastifyInstance,
  storage: ModuleStorage,
  access: PlayAccess,
  lifecycle: ScenarioCombatLifecycle,
  autoCombat?: AutoCombat,
) {
  const combats = storage.collection<CombatState>("coc7Combats"),
    cards = storage.collection<Card>("coc7Characters"),
    npcs = storage.collection<any>("coc7Npcs"),
    messages = storage.collection<any>("coc7Messages");
  // A shared card cannot spend the same ammunition in two simultaneous rooms.
  for await (const c of combats.find({
    status: "active",
    activeActorKeys: { $exists: false },
  } as any))
    await combats.updateOne({ _id: c._id }, {
      $set: { activeActorKeys: c.actors.map((a) => a.key) },
    } as any);
  await combats.createIndex(
    { activeActorKeys: 1 },
    { unique: true, partialFilterExpression: { status: "active" } },
  );
  await combats.createIndex(
    { scenarioId: 1 },
    { unique: true, partialFilterExpression: { status: "active" } },
  );
  await lifecycle.recover();
  // Each step works on a fresh copy of the combat. Its dice go into a batch tied to that copy
  // and travel on the roll messages of the step's outbox (`_pendingDice`), so they are stored by
  // the version-checked write and recorded as each message is published. A step that loses the
  // version check records nothing, and a published roll message always holds its own dice, so a
  // Luck spend on it can record the original first.
  const stepDice = new WeakMap<CombatState, { batch: DiceBatch; actorId: string }>();
  function withDice(next: CombatState, actorId: string) {
    // A battle persisted before the component was disabled can still be played manually.
    if (!autoCombat && next.mode === "auto") {
      next.mode = "manual";
      next.autoPaused = false;
    }
    stepDice.set(next, { batch: access.dice.batch(), actorId });
    return next;
  }
  function dice(s: CombatState): [DiceBatch, CocRollContext] {
    const step = stepDice.get(s);
    if (!step) throw new Error("A combat step rolled dice without a dice batch.");
    return [step.batch, { tableId: s.scenarioId, actorId: step.actorId, visibility: "table" }];
  }
  const room = async (req: FastifyRequest, write = false) => {
    const s = await access.loadScenario((req.params as any).id, req);
    access.roomAccess(s, req);
    if (write && s.status !== "active") bad("调查已结束。");
    return s;
  };
  const keeper = (s: Scenario, req: FastifyRequest) => {
    if (s.keeperId !== req.user.id) bad("只有本剧本守密人可以执行此操作。", "COC_KEEPER", 403);
  };
  async function actorFor(
    s: Scenario,
    m: any,
    tie: number,
    narrative = false,
  ): Promise<CombatActor> {
    let name: string,
      dex: number | undefined,
      con: number | undefined,
      hp: number | undefined,
      hpMax: number | undefined,
      build: number | undefined,
      dbonus = "",
      dodge: number,
      aid: number,
      medicine: number,
      ownerId = s.keeperId,
      ws: any[],
      stored: any = {},
      condition: any,
      major: boolean,
      combatLines: CombatActor["combatLines"];
    if (m.kind === "investigator") {
      const p = s.participants.find((p) => p.characterId === m.id);
      if (!p) bad("调查员未参加本剧本。");
      const c = await cards.findOne({ _id: m.id });
      if (!c) bad("调查员不存在。");
      const sheet = normalizedSheet(c!.profile),
        skills = fullSkills(c!.profile, c!.stats, c!.growth),
        d = derived(c!.stats, c!.profile.age);
      name = c!.profile.name;
      dex = c!.stats.DEX;
      con = c!.stats.CON;
      hp = c!.resources.hp;
      hpMax = d.hpMax;
      dbonus = d.damageBonus;
      build = d.build;
      ownerId = c!.ownerId;
      stored = (c as any).ammunition ?? {};
      condition = (c as any).combatStatus?.condition ?? "normal";
      major = !!(c as any).combatStatus?.major;
      dodge = skills.find((k) => k.name === "闪避")?.value ?? Math.floor(dex / 2);
      aid = skills.find((k) => k.name === "急救")?.value ?? 0;
      medicine = skills.find((k) => k.name === "医学")?.value ?? 0;
      ws = equippedWeapons(sheet.backpack, skills, dbonus).filter(Boolean);
    } else {
      const n = await npcs.findOne({ _id: m.id, scenarioId: s._id, keeperId: s.keeperId });
      if (!n) bad("NPC 不属于本剧本。");
      name = n.name;
      combatLines = n.combatLines;
      dex = n.stats.DEX;
      con = n.stats.CON;
      hp = n.hp;
      hpMax = n.hpMax;
      stored = n.ammunition ?? {};
      condition = n.combatStatus?.condition ?? "normal";
      major = !!n.combatStatus?.major;
      const stats =
        Number.isFinite(n.stats.STR) && Number.isFinite(n.stats.SIZ)
          ? derived(n.stats as Stats, 25)
          : undefined;
      build = m.build ?? parseBuild(n.build) ?? stats?.build;
      dbonus = n.damageBonus || stats?.damageBonus || "";
      dodge =
        n.skills.find((k: any) => /^(闪避|dodge)$/i.test(k.name))?.value ??
        (dex === undefined ? 0 : Math.floor(dex / 2));
      aid = n.skills.find((k: any) => /^(急救|first aid)$/i.test(k.name))?.value ?? 0;
      medicine = n.skills.find((k: any) => /^(医学|医疗|medicine)$/i.test(k.name))?.value ?? 0;
      if (m.armor === undefined && n.armor && !/^\d+$/.test(n.armor))
        bad(`${name} 的护甲需要 KP 填写数值。`);
      m = { ...m, armor: m.armor ?? Number(n.armor || 0) };
      ws = n.weapons.map((w: any, i: number) => ({
        ...w,
        slot: i,
        success: w.value ?? n.skills.find((k: any) => k.name === w.skill)?.value,
        ammo: w.ammo ?? "0",
        malfunction: w.malfunction ?? "100",
      }));
      if (!ws.length) {
        const brawl = n.skills.find((k: any) => /斗殴|brawl/i.test(k.name))?.value;
        if (brawl !== undefined)
          ws = [
            {
              slot: 0,
              name: "肉搏",
              skill: "斗殴",
              success: brawl,
              damage: "1D3+DB",
              ammo: "0",
              malfunction: "100",
            },
          ];
      }
    }
    if (
      dex === undefined ||
      con === undefined ||
      hp === undefined ||
      hpMax === undefined ||
      hpMax <= 0
    )
      bad(`${name} 缺少 DEX、CON、HP 或 HP 上限，请先补齐。`);
    const preview = m.weapon === undefined;
    if (new Set(m.ammo.map((a: { slot: number }) => a.slot)).size !== m.ammo.length)
      bad("同一个武器槽不能登记多份弹药。");
    const weapons: CombatWeapon[] = ws.map((w) => {
      const keyFor = (capacity: number) =>
        fingerprint({
          name: w.name,
          skill: w.skill,
          damage: w.damage,
          capacity,
        });
      const prior = stored[String(w.slot)];
      const ammo = m.ammo.find((a: { slot: number }) => a.slot === w.slot);
      const rules = weaponRules(w, dbonus, ammo?.capacity);
      // Old ammunition records identify a magazine by the same capacity-dependent key.
      // Restore it for preview only; deployment still requires an explicit loadout.
      const previous = prior && rules.capacities?.find((n) => keyFor(n) === prior.key);
      const capacity = (preview && previous) || rules.capacity;
      const key = keyFor(capacity);
      const missing = !preview && rules.capacities?.length && !ammo?.capacity;
      if (ammo?.capacity !== undefined && ammo.capacity !== capacity)
        bad(`「${w.name}」的弹匣规格不匹配。`);
      const useAmmo = !rules.manualOnly && !missing && ammo;
      return {
        slot: w.slot,
        name: w.name,
        // The view requires a number. Missing skill is manual-only and is never rolled.
        skill: Number.isFinite(w.success) ? w.success : 0,
        damage: w.damage,
        ...rules,
        capacity,
        ...(missing &&
          !rules.manualOnly && {
            manualOnly: true,
            manualReason: "本场尚未确认弹匣规格和余弹",
          }),
        impale: !!w.impale,
        rounds: useAmmo
          ? ammo.rounds
          : prior?.key === key
            ? prior.rounds
            : rules.capacities?.length
              ? 0
              : capacity,
        reserve: useAmmo ? ammo.reserve : prior?.key === key ? prior.reserve : 0,
        jammed: (prior?.key === key || !!previous) && !!prior.jammed,
        malfunction: Number(/^\d+$/.test(w.malfunction) ? w.malfunction : 100),
        key,
      };
    });
    // Only the candidate preview omits the slot. A submitted choice must not silently change.
    const selected = weapons.find((w) =>
      m.weapon === undefined ? !w.manualOnly : w.slot === m.weapon,
    );
    if (!selected && (!narrative || weapons.some((w) => !w.manualOnly))) {
      const reasons =
        m.weapon === undefined
          ? weapons.map((w) => `「${w.name}」${w.manualReason}`).join("；")
          : "";
      return bad(`${name} 没有选定可用武器。${reasons}`);
    }
    if (selected?.manualOnly && !narrative)
      bad(`「${selected.name}」仅限 KP 手动裁定：${selected.manualReason}`);
    for (const w of weapons)
      if (w.rounds > w.capacity && w.firearm && !w.manualOnly) bad(`${name} 当前弹药超过弹容量。`);
    if (m.readyFirearm && !selected?.firearm) bad(`${name} 只有已准备的火器才能获得 DEX+50。`);
    return {
      key: `${m.kind}:${m.id}`,
      ...(combatLines && { combatLines }),
      kind: m.kind,
      id: m.id,
      ownerId,
      name,
      side: m.side,
      dex: dex!,
      con: con!,
      hp: hp!,
      hpMax: hpMax!,
      db: dbonus,
      ...(build !== undefined && { build }),
      armor: m.armor ?? 0,
      dodge,
      aid,
      medicine,
      weapons,
      weapon: selected?.slot ?? weapons[0]?.slot ?? 0,
      readyFirearm: m.readyFirearm,
      initiative: dex! + (m.readyFirearm ? 50 : 0),
      attacks: m.attacks,
      used: 0,
      defenses: 0,
      skipAttack: false,
      condition,
      major,
      wound: 0,
      aidWound: -1,
      defense: m.defense,
      tie,
    };
  }
  const view = (s: CombatState | null, req: FastifyRequest, kp: string) =>
    s
      ? {
          combatId: s.combatId,
          version: s.version,
          status: s.status,
          mode: !autoCombat && s.mode === "auto" ? "manual" : s.mode,
          ...(s.scene ? { scene: s.scene } : {}),
          round: s.round,
          index: s.index,
          order: s.order,
          autoPaused: !!autoCombat && !!s.autoPaused,
          opening: s.openingDone || !s.opening ? undefined : project(s.opening, openingFields),
          // The defender needs the response type, not the attacker's private weapon list.
          pending: s.pending
            ? project(
                {
                  ...s.pending,
                  firearm: s.actors
                    .find((a) => a.key === s.pending!.attacker)
                    ?.weapons.find((w) => w.slot === s.pending!.weapon)?.firearm,
                },
                pendingFields,
              )
            : null,
          // The sheet behind an actor only for its keeper and its owner.
          actors: s.actors.map((a) =>
            actorView(a, req.user.id === kp || req.user.id === a.ownerId),
          ),
          updatedAt: s.updatedAt,
        }
      : null;
  function announce(s: CombatState, content: string, extra: any = {}) {
    s.outbox.push({
      _id: randomUUID(),
      scenarioId: s.scenarioId,
      userId: extra.userId ?? s.keeperId,
      author: extra.author ?? "战斗记录",
      kind: "system",
      content,
      createdAt: new Date(),
      ...extra,
    });
  }
  /** Sends what a step announced, with its dice, to the channel of the combat's scene. */
  async function place(s: CombatState) {
    if (!s.scene) return;
    const said = await access.push.scenes.stamp(s.scenarioId, s.scene);
    for (const m of s.outbox) {
      Object.assign(m, said);
      for (const d of m._pendingDice ?? []) Object.assign(d, said);
    }
  }
  // Only a triggered line enters the normal outbox, in the same versioned write as
  // its action. Replaying an operation never creates another copy of the line.
  function speak(s: CombatState, actor: CombatActor, cue: NpcLineCue) {
    if (!autoCombat || s.mode !== "auto" || actor.kind !== "npc") return;
    const text = autoCombat.line(cue, actor.combatLines);
    if (text)
      announce(s, text, {
        kind: "text",
        npcId: actor.id,
        author: actor.name,
        authorRole: "gm",
        presentation: "bubble",
      });
  }
  function healthLines(previous: CombatState, next: CombatState) {
    if (!autoCombat || next.mode !== "auto") return;
    for (const actor of next.actors) {
      if (actor.kind !== "npc") continue;
      const old = previous.actors.find((item) => item.key === actor.key);
      if (!old || !eligible(old)) continue;
      if (!eligible(actor)) {
        if (!actor.downSpoken) speak(next, actor, "down");
        actor.downSpoken = true;
      } else if (!actor.halfSpoken && old.hp > old.hpMax / 2 && actor.hp <= actor.hpMax / 2) {
        speak(next, actor, "halfHp");
        actor.halfSpoken = true;
      }
    }
  }
  function effect(s: CombatState, a: CombatActor, hpDelta = 0) {
    s.effects.push({
      id: randomUUID(),
      kind: a.kind,
      actorId: a.id,
      hpDelta,
      ammunition: Object.fromEntries(
        a.weapons
          .filter((w) => w.firearm && !w.manualOnly)
          .map((w) => [
            String(w.slot),
            { key: w.key, rounds: w.rounds, reserve: w.reserve, jammed: !!w.jammed },
          ]),
      ),
      combatStatus: { condition: a.condition, major: a.major },
      at: new Date(),
    });
  }
  async function flush(s: CombatState) {
    // Investigators whose card this flush changed, and whether an NPC changed.
    const changedCards = new Set<string>();
    let changedNpcs = false;
    for (const e of s.effects) {
      const col: any = e.kind === "investigator" ? cards : npcs;
      for (let attempt = 0; attempt < 16; attempt++) {
        const c = await col.findOne({ _id: e.actorId });
        if (!c) bad("参战人物已不存在，待完成的资源操作保留。");
        if (c._combatApplied?.[e.id]) break;
        const before = e.kind === "investigator" ? c.resources.hp : c.hp,
          after = Math.max(0, before + (e.hpDelta ?? 0));
        // A status/HP change must not erase or initialise ammunition on manual-only slots.
        const ammunition = { ...e.ammunition };
        const actor = s.actors.find((a) => a.kind === e.kind && a.id === e.actorId);
        for (const w of actor?.weapons ?? [])
          if (w.manualOnly && c.ammunition?.[w.slot]) ammunition[w.slot] = c.ammunition[w.slot];
        const update: any = {
          $set: {
            ...(e.hpDelta !== undefined && {
              [e.kind === "investigator" ? "resources.hp" : "hp"]: after,
            }),
            ...(e.ammunition && { ammunition }),
            ...(e.combatStatus && { combatStatus: e.combatStatus }),
            // Explicit keeper rulings are absolute, unlike a damage/healing delta. Do
            // not initialise or overwrite ammunition while recording such a ruling.
            ...(e.hp !== undefined && {
              [e.kind === "investigator" ? "resources.hp" : "hp"]: e.hp,
            }),
            ...(e.hpMax !== undefined && e.kind === "npc" && { hpMax: e.hpMax }),
            [`_combatApplied.${e.id}`]: true,
            updatedAt: new Date(),
          },
          $inc: { version: 1 },
        };
        const changed = await col.updateOne(
          { _id: c._id, version: c.version, [`_combatApplied.${e.id}`]: { $exists: false } },
          update,
        );
        if (changed.modifiedCount) {
          if (e.kind === "investigator") changedCards.add(c._id);
          else changedNpcs = true;
          break;
        }
        if (attempt === 15) bad("资源正在更新，请稍后用原请求重试。");
      }
      await combats.updateOne({ _id: s._id }, { $pull: { effects: { id: e.id } } });
    }
    for (const m of s.outbox) {
      const written = await messages.updateOne(
        { _id: m._id },
        { $setOnInsert: m },
        { upsert: true },
      );
      if (written.upsertedCount) access.push.chat(s.scenarioId, m);
      if (m._pendingDice?.length) await access.dice.settleCommitted(messages, m._id);
      await combats.updateOne({ _id: s._id }, { $pull: { outbox: { _id: m._id } } });
    }
    await lifecycle.releaseFinished(s);
    // The combat moved on. A changed card is announced to every scenario it plays in or is
    // enrolled in (its new version voids reviews elsewhere too); a changed NPC to those who may
    // read the keeper's NPCs.
    access.push.changed(s.scenarioId, "combat");
    for (const id of changedCards) await access.cardChanged(id);
    if (changedNpcs) access.push.changed(s.scenarioId, "npcs", "secrets");
  }
  for await (const s of combats.find({
    $or: [{ "effects.0": { $exists: true } }, { "outbox.0": { $exists: true } }],
  }))
    await flush(s);
  async function syncResources(s: CombatState) {
    for (const a of s.actors) {
      const c: any = await (a.kind === "investigator" ? cards : npcs).findOne({ _id: a.id });
      if (!c) bad("参战人物已不存在。");
      const hp = a.kind === "investigator" ? c.resources.hp : c.hp;
      if (a.kind === "npc" && c.hpMax > 0) a.hpMax = c.hpMax;
      if (hp < a.hp) a.wound++;
      a.hp = hp;
      a.major = !!c.combatStatus?.major;
      a.condition = c.combatStatus?.condition ?? (hp === 0 ? "unconscious" : "normal");
    }
  }
  async function write(old: CombatState, next: CombatState, op: string, hash: string) {
    if (old._mythosBusy) bad("角色资源正在更新，请稍后重试。", "COC_COMBAT_STALE");
    healthLines(old, next);
    victory(next);
    const carried = new Set(
      next.outbox.flatMap((m) => (m._pendingDice ?? []).map((d: DiceRollDoc) => d._id)),
    );
    if (stepDice.get(next)?.batch.drafts.some((d) => !carried.has(d._id)))
      throw new Error("A combat roll is not carried by a message of its step.");
    await place(next);
    next.version = old.version + 1;
    next.updatedAt = new Date();
    next.operations[op] = { hash };
    const changed = await combats.replaceOne(
      {
        _id: old._id,
        version: old.version,
        _luckReservation: { $exists: false },
        _mythosBusy: { $exists: false },
        // A completed charge also invalidates a draft that predates its reservation.
        _mythosEpoch: old._mythosEpoch ?? { $exists: false },
        effects: { $size: 0 },
        outbox: { $size: 0 },
      },
      next,
    );
    if (!changed.modifiedCount)
      bad("战斗状态已改变，请刷新；不要重新生成操作编号。", "COC_COMBAT_STALE");
    await flush(next);
    return (await combats.findOne({ _id: next._id }))!;
  }
  function completeTurn(s: CombatState, a: CombatActor) {
    a.used++;
    if ((s.opening && !s.openingDone) || a.used >= a.attacks || a.hp <= 0) advance(s);
  }
  function victory(s: CombatState) {
    const reason = endReason(s);
    if (!reason) return;
    s.status = "ended";
    s.autoPaused = false;
    announce(
      s,
      reason === "investigators"
        ? "战斗结束：所有参战调查员均已失去行动能力。剩余阵营的后续行动由守密人裁定。"
        : "战斗结束：已无两个阵营能够继续行动。倒地、重伤、死亡与后续救治仍由守密人确认。",
    );
  }
  function roll(
    s: CombatState,
    a: CombatActor,
    target: number,
    label: string,
    purpose: string,
    id: string,
    bonus = 0,
  ): { roll: CombatRoll; records: DiceRollDoc[] } {
    const { result, records } = percentile(
      ...dice(s),
      target,
      "regular",
      bonus,
      `${a.name} · ${label}：${purpose}`,
    );
    return {
      roll: {
        ...result,
        kind: "skill",
        ...(a.kind === "investigator" ? { characterId: a.id } : {}),
        characterName: a.name,
        label,
        purpose,
        combatId: s.combatId,
        attackId: id,
      },
      records,
    };
  }
  function respond(
    s: CombatState,
    choice: NonNullable<CombatCommand["defense"]>,
    command?: CombatCommand,
  ) {
    const p = s.pending!,
      attacker = s.actors.find((a) => a.key === p.attacker)!,
      target = s.actors.find((a) => a.key === p.target)!,
      weapon = attacker.weapons.find((w) => w.slot === p.weapon)!;
    if (s.opening && !s.openingDone && s.opening.awareness === "unaware") choice = "none";
    if (
      (weapon.firearm && !["dive", "none"].includes(choice)) ||
      (!weapon.firearm && choice === "dive")
    )
      bad("近战使用闪避／反击／战技反制，枪击只能选择找掩体或不应对。");
    let defenseDice: DiceRollDoc[] = [];
    if (choice !== "none") {
      const dw = target.weapons.find((w) => w.slot === target.weapon);
      const counter = choice === "fight_back" || choice === "maneuver";
      if (counter && (!dw || dw.projectile || !canFightBack(dw)))
        bad("反击或战技反制需要近战武器，请由 KP 设置或改选闪避。");
      let purpose =
        choice === "dive" ? "卧倒寻找掩体" : choice === "dodge" ? "闪避攻击" : "近战反击";
      let bonus = 0;
      if (choice === "maneuver") {
        if (command?.intent === "custom" && !command.reason) bad("请说明自定战技的意图。");
        const penalty = buildPenalty(target, attacker);
        bonus = Math.max(-2, (command?.bonus ?? 0) - penalty);
        purpose = `战技反制${command?.intent ? ` · ${intentions[command.intent]}` : ""}`;
        announce(
          s,
          `${target.name} 选择${purpose}，体格惩罚 ${penalty} 枚。${command?.reason ?? ""}`,
        );
      }
      const defense = roll(
        s,
        target,
        counter ? dw!.skill : target.dodge,
        counter ? dw!.name : "闪避",
        purpose,
        p.id,
        bonus,
      );
      p.defenseRoll = defense.roll;
      defenseDice = defense.records;
      if (choice === "dive") {
        target.skipAttack = true;
        announce(s, `${target.name} 卧倒找掩体，放弃下一次攻击。`);
      }
    }
    p.defense = choice;
    p.phase = "luck";
    p.confirmed = [];
    if (autoCombat && s.mode === "auto" && !s.autoPaused && !manualResponse(p)) {
      for (const a of [attacker, target]) if (a.kind === "npc") p.confirmed.push(a.key);
    }
    // NPCs cannot spend Luck. For an investigator's dive, persist only the defense
    // until confirmation so the shooter never sees a provisional set of dice.
    if (choice !== "dive" || target.kind === "npc") rollAttack(s);
    if (p.defenseRoll) p.defenseMessageId = addRoll(s, target, p.defenseRoll, defenseDice);
  }
  function addRoll(s: CombatState, a: CombatActor, r: CombatRoll, records: DiceRollDoc[]) {
    const mid = randomUUID();
    announce(
      s,
      `${a.name} · ${r.label}：${r.value}/${r.target}${r.success ? " 成功" : " 失败"}${r.malfunction ? "（火器故障）" : ""}`,
      {
        _id: mid,
        userId: a.ownerId,
        author: a.name,
        kind: "roll",
        roll: r,
        _diceRollIds: records.map((d) => d._id),
        _pendingDice: records,
      },
    );
    return mid;
  }
  function rollAttack(s: CombatState) {
    const p = s.pending!,
      attacker = s.actors.find((a) => a.key === p.attacker)!,
      target = s.actors.find((a) => a.key === p.target)!,
      weapon = attacker.weapons.find((w) => w.slot === p.weapon)!;
    if (p.attackRoll) return;
    let bonus = p.bonus;
    if (p.intent) bonus -= buildPenalty(attacker, target);
    if (p.progressive) bonus -= Math.min(2, p.groupIndex ?? 0);
    if (p.defense === "dive") {
      if (p.defenseRoll!.success) bonus--;
      if (!p.groupIndex)
        announce(
          s,
          `${target.name} 找掩体${p.defenseRoll!.success ? "成功，射手获得一枚惩罚骰" : "失败，未能取得掩体优势"}。`,
        );
    }
    if (!weapon.firearm) {
      if (target.defenses >= target.attacks) bonus++;
      target.defenses++;
    }
    if (s.opening && !s.openingDone && s.opening.awareness === "unaware") {
      if (s.opening.advantage === "bonus" || weapon.firearm) bonus++;
      if (s.opening.advantage === "automatic" && !weapon.firearm) p.automatic = true;
    }
    if (weapon.firearm && p.range === "point_blank") bonus++;
    if (Math.abs(bonus) > 2)
      announce(s, "奖惩骰合计超出两枚，本次按两枚掷骰，额外难度请守密人裁定。");
    const difficulty = p.range === "long" ? "hard" : p.range === "extreme" ? "extreme" : "regular";
    const purpose = p.intent
      ? `战技 · ${intentions[p.intent]} ${target.name}`
      : `攻击 ${target.name}${p.fireMode ? ` · ${fireModes[p.fireMode]}第 ${p.groupIndex! + 1} 组` : ""}`;
    const { result: r, records: attackDice } = percentile(
      ...dice(s),
      weapon.skill,
      difficulty,
      Math.max(-2, Math.min(2, bonus)),
      `${attacker.name} · ${weapon.name}：${purpose}`,
    );
    p.attackRoll = {
      ...r,
      kind: "skill",
      ...(attacker.kind === "investigator" ? { characterId: attacker.id } : {}),
      characterName: attacker.name,
      label: weapon.name,
      purpose,
      combatId: s.combatId,
      attackId: p.id,
      ...(weapon.firearm && r.value >= weapon.malfunction ? { malfunction: true } : {}),
    };
    if (p.attackRoll.malfunction) {
      p.attackRoll.success = false;
      if (!p.fireMode) {
        weapon.jammed = true;
        effect(s, attacker);
      }
    }
    p.attackMessageId = addRoll(s, attacker, p.attackRoll, attackDice);
    if (p.tactics?.includes("melee") && r.level === "fumble")
      announce(s, "射入混战大失败，存在误伤风险；对象与后果由守密人裁定。");
  }
  function dealDamage(
    s: CombatState,
    hitter: CombatActor,
    receiver: CombatActor,
    w: CombatWeapon,
    mode: ReturnType<typeof damageMode>,
    label: string,
    segment?: number,
  ) {
    const { result: d, records: damageDice } = damage(
        ...dice(s),
        damageExpression(w, segment),
        hitter.db,
        mode,
        `${hitter.name} · ${w.name}：伤害 ${receiver.name}`,
      ),
      loss = Math.max(0, d.total - receiver.armor);
    const before = receiver.hp;
    receiver.hp = Math.max(0, receiver.hp - loss);
    if (loss) receiver.wound++;
    if (loss >= receiver.hpMax / 2) {
      receiver.major = true;
      announce(
        s,
        `${receiver.name} 受到重伤并倒地：需要体质检定确认是否昏迷；请守密人裁定后更新战斗状态。`,
      );
    }
    if (receiver.hp === 0) receiver.condition = receiver.major ? "dying" : "unconscious";
    if (loss >= receiver.hpMax)
      announce(
        s,
        `${receiver.name} 受到接近或超过最大 HP 的单次伤害，请守密人确认即时死亡规则与特殊防护。`,
      );
    announce(
      s,
      `${hitter.name} ${label} ${receiver.name}：${d.expression} = ${d.total}，护甲 ${receiver.armor}，实际伤害 ${loss}，HP ${before} → ${receiver.hp}。`,
      {
        kind: "roll",
        author: hitter.name,
        userId: hitter.ownerId,
        roll: {
          kind: "damage",
          ...d,
          characterName: hitter.name,
          label: w.name,
          purpose: `伤害 ${receiver.name}`,
          combatId: s.combatId,
        },
        _diceRollIds: damageDice.map((r) => r._id),
        _pendingDice: damageDice,
      },
    );
    return loss;
  }
  function settle(s: CombatState) {
    const p = s.pending!,
      attacker = s.actors.find((a) => a.key === p.attacker)!,
      target = s.actors.find((a) => a.key === p.target)!;
    if (p.fireMode) bad("连射每组必须由守密人登记实射和命中。");
    const source = calculateHit(s, p);
    if (source !== "neither" && !p.attackRoll!.malfunction) {
      const counter = source === "defender";
      const hitter = counter ? target : attacker,
        receiver = counter ? attacker : target;
      if (counter ? p.defense === "maneuver" : p.intent) {
        announce(
          s,
          `${hitter.name} 对 ${receiver.name} 的${counter ? "战技反制" : `战技「${intentions[p.intent!]}」`}成功。效果由守密人裁定，不自动造成伤害或改变装备。`,
        );
      } else {
        const w = hitter.weapons.find((w) => w.slot === (counter ? hitter.weapon : p.weapon))!;
        const mode = damageMode(w, counter ? p.defenseRoll!.level : p.attackRoll!.level, counter);
        const loss = dealDamage(
          s,
          hitter,
          receiver,
          w,
          mode,
          counter ? "反击" : "命中",
          counter ? undefined : p.segment,
        );
        effect(s, receiver, -loss);
      }
    } else announce(s, `${attacker.name} 对 ${target.name} 的攻击没有造成伤害。`);
    delete s.pending;
    completeTurn(s, attacker);
  }
  function volley(s: CombatState, b: CombatCommand) {
    const p = s.pending;
    if (!p?.fireMode) bad("当前没有待确认的连射组。");
    const attacker = s.actors.find((a) => a.key === p.attacker)!;
    const target = s.actors.find((a) => a.key === p.target)!;
    const w = attacker.weapons.find((w) => w.slot === p.weapon)!;
    const result = volleyResult(p, w, b);
    w.rounds -= result.fired;
    if (result.jam) w.jammed = true;
    if (result.fired || result.jam) effect(s, attacker);
    announce(
      s,
      `守密人确认 ${attacker.name} 对 ${target.name} 的${fireModes[p.fireMode]}第 ${result.index} 组：实射 ${result.fired} 发，命中 ${result.hits} 发，其中穿刺 ${result.impales} 发，余弹 ${w.rounds}/${w.capacity}。${result.jam ? "火器故障，停火。" : result.stop ? "射击结束。" : ""}${b.reason}`,
    );
    let loss = 0;
    for (let i = 0; i < result.hits; i++) {
      const impale = i < result.impales;
      loss += dealDamage(
        s,
        attacker,
        target,
        w,
        impale ? "impale" : "normal",
        `第 ${i + 1} 发${impale ? "穿刺" : "命中"}`,
        p.segment,
      );
    }
    if (result.hits) effect(s, target, -loss);
    if (result.stop) {
      delete s.pending;
      completeTurn(s, attacker);
      return;
    }
    // The cover roll is final. Only the fresh shooter message can accept Luck now.
    p.groupIndex = result.index;
    p.fired = result.total;
    p.confirmed = [p.target];
    delete p.attackRoll;
    delete p.attackMessageId;
    rollAttack(s);
  }
  function attack(s: CombatState, a: CombatActor, b: AttackDeclaration) {
    if (s.pending) bad("请先处理当前攻击与燃运确认。");
    if (a.skipAttack) bad("该角色因为卧倒找掩体，必须放弃这次攻击；可执行其他动作或结束回合。");
    const target = s.actors.find((x) => x.key === b.target);
    if (!target || target.side === a.side || !eligible(target)) bad("请选择仍能行动的敌方目标。");
    if (
      s.opening &&
      !s.openingDone &&
      (a.key !== s.opening.attacker || target!.key !== s.opening.target)
    )
      bad("突袭阶段只能攻击 KP 指定的目标。");
    const w = a.weapons.find((w) => w.slot === (b.weapon ?? a.weapon));
    if (!w) bad("该武器不存在。");
    if (w.manualOnly || w.projectile)
      bad(`「${w.name}」仅限 KP 手动裁定：${w.manualReason ?? "特殊攻击"}`);
    if (w.firearm && (w.rounds < 1 || w.jammed)) bad("枪械无弹药或发生故障。");
    if (!w.firearm && b.range !== "base") bad("距离档位仅用于火器攻击。");
    if (b.action === "maneuver") {
      if (!canFightBack(w)) bad("请使用近战武器进行战技。");
      if (!b.intent || (b.intent === "custom" && !b.reason)) bad("请说明战技意图。");
      buildPenalty(a, target);
    } else if (b.intent) bad("战技意图仅用于战技动作。");
    const expression = damageExpression(w, b.segment);
    const plan = firePlan(w, b);
    speak(s, a, "attack");
    a.weapon = w.slot;
    a.readyFirearm = w.firearm;
    a.initiative = a.dex + (w.firearm ? 50 : 0);
    if (w.firearm && !plan) {
      w.rounds--;
      effect(s, a);
      announce(s, `${a.name} 使用 ${w.name}，弹药余量 ${w.rounds}/${w.capacity}。`);
    }
    s.pending = {
      id: randomUUID(),
      attacker: a.key,
      target: target.key,
      weapon: w.slot,
      range: b.range,
      bonus: b.bonus,
      ...(b.intent && { intent: b.intent }),
      ...(b.reason && { reason: b.reason }),
      ...(b.segment !== undefined && { segment: b.segment }),
      ...(b.tactics?.length && { tactics: b.tactics }),
      ...plan,
      phase: "response",
      confirmed: [],
    };
    const action = b.intent
      ? `战技「${intentions[b.intent]}」`
      : plan
        ? `${fireModes[plan.fireMode]}（计划 ${plan.shots} 发，每组 ${plan.groupSize} 发${plan.progressive ? "，累进惩罚" : ""}）`
        : "攻击";
    const segment = b.segment !== undefined ? `第 ${b.segment + 1} 段伤害 ${expression}。` : "";
    announce(
      s,
      `${a.name} 对 ${target.name} 发起${action}，等待防守方选择应对。${segment}${tacticalNote(b.tactics)}${b.reason}`,
    );
    if (s.opening && !s.openingDone && s.opening.awareness === "unaware") respond(s, "none");
    else if (
      autoCombat &&
      s.mode === "auto" &&
      !s.autoPaused &&
      target.kind === "npc" &&
      !manualResponse(s.pending)
    ) {
      const choice = w!.firearm ? (lowHealth(target!) ? "dive" : "none") : target!.defense;
      if (
        choice === "fight_back" &&
        !target!.weapons.some((dw) => dw.slot === target!.weapon && canFightBack(dw))
      ) {
        announce(s, `${target!.name} 的当前武器无法反击，请守密人选择应对方式。`);
        return;
      }
      respond(s, choice);
    }
  }
  function aim(s: CombatState, a: CombatActor, b: CombatCommand) {
    const target = s.actors.find((actor) => actor.key === b.target);
    if (!target || !eligible(target) || target.side === a.side || !b.reason)
      bad("请选择仍能行动的敌方目标并说明瞄准或战术意图。");
    if (s.opening && !s.openingDone && s.opening.target !== target.key)
      bad("突袭阶段只能瞄准 KP 指定的目标。");
    announce(
      s,
      `${a.name} 瞄准 ${target.name}：${b.reason}。${tacticalNote(b.tactics)}后续修正与解除由守密人裁定。`,
    );
    completeTurn(s, a);
  }
  function reload(s: CombatState, a: CombatActor, slot?: number, command?: CombatCommand) {
    const w = a.weapons.find((w) => w.slot === (slot ?? a.weapon));
    if (!w?.firearm || w.manualOnly || w.reserve < 1) bad("没有可装填的备用弹药。");
    const count = Math.min(w!.capacity - w!.rounds, w!.reserve);
    if (count <= 0) bad("弹仓已满。");
    w!.rounds += count;
    w!.reserve -= count;
    effect(s, a);
    announce(
      s,
      `${a.name} 装填 ${count} 发，${w!.name} ${w!.rounds}/${w!.capacity}，备用 ${w!.reserve}。${tacticalNote(command?.tactics)}${command?.reason ?? ""}`,
    );
    advance(s);
  }
  function treat(s: CombatState, a: CombatActor, action: "aid" | "medicine", key?: string) {
    const target = s.actors.find((x) => x.key === (key ?? a.key));
    if (!target || target.condition === "dead" || target.hp >= target.hpMax)
      return bad("请选择尚未死亡且 HP 未满的参战角色，不限阵营。");
    const firstAid = action === "aid";
    const label = firstAid ? "急救" : "医学";
    const skill = a[action] ?? 0;
    if (skill <= 0) return bad(`当前角色没有可用的${label}技能。`);
    if (firstAid && target.aidWound === target.wound) return bad("该伤势已经尝试过急救。");
    speak(s, a, "heal");
    if (firstAid) target.aidWound = target.wound;
    const { roll: r, records } = roll(s, a, skill, label, `救治 ${target.name}`, randomUUID());
    const restore = firstAid && r.success && target.hp > 0;
    if (restore) {
      target.hp++;
      effect(s, target, 1);
    }
    // Give the keeper a chance to rule before an autonomous NPC takes its turn.
    const ruling = !firstAid || r.level === "fumble" || (r.success && target.hp === 0);
    if (ruling && s.mode === "auto") s.autoPaused = true;
    announce(
      s,
      `${a.name} 对 ${target.name} 进行${label}：${r.value}/${r.target}，${r.level === "fumble" ? "大失败" : r.success ? "成功" : "失败"}${restore ? "，恢复 1 HP" : ""}。${ruling ? "请 KP 裁定耗时与后果。" : ""}`,
      {
        kind: "roll",
        author: a.name,
        userId: a.ownerId,
        roll: r,
        _diceRollIds: records.map((d) => d._id),
        _pendingDice: records,
      },
    );
    advance(s);
  }
  // The SDK bounds the loop. Only this module chooses and resolves a CoC7 action.
  async function drain(initial: CombatState, actorId: string) {
    if (!autoCombat) return initial;
    return autoCombat.drain(initial, {
      running: (s) => s.status === "active" && s.mode === "auto" && !s.autoPaused,
      async prepare(s) {
        const draft = withDice(structuredClone(s), actorId);
        await syncResources(draft);
        return draft;
      },
      decide: decideCocTurn,
      apply(next, decision) {
        const a = currentActor(next)!;
        switch (decision.action) {
          case "settle":
            return settle(next);
          case "skip":
            return advance(next);
          case "finish":
            return; // write checks the final state, including a fresh resource sync.
          case "heal":
            return treat(next, a, "aid");
          case "reload":
            return reload(next, a, decision.slot);
          case "pass":
            announce(next, `${a.name} 本轮没有可用的自动行动，跳过本轮。`);
            return advance(next);
          case "manual":
            announce(next, `${a.name} 的特殊攻击需由守密人裁定，本轮保留手动处理。`);
            next.mode = "manual";
            return;
          case "attack":
            return attack(next, a, {
              action: "attack",
              reason: "",
              target: decision.target,
              weapon: decision.slot,
              range: "base",
              bonus: 0,
            });
        }
      },
      save(s, next, kind) {
        if (kind === "pause") {
          next.autoPaused = true;
          return write(s, next, `pause_${s.version}`, "pause");
        }
        return write(
          s,
          next,
          `auto_${s.version}`,
          fingerprint({ combatId: s.combatId, version: s.version }),
        );
      },
    });
  }
  function checkMode(mode: string) {
    if (mode === "auto" && !autoCombat)
      throw new ApiError(409, "COC_AUTO_COMBAT_DISABLED", "本模块未启用 NPC 自律，请选择手操。");
  }
  function adjust(s: CombatState, b: CombatCommand) {
    const a = s.actors.find((actor) => actor.key === b.target);
    const patch = b.changes;
    if (!a || !patch || !b.reason) return bad("请选择参战角色，填写调整内容和裁定原因。");
    if (patch.hpMax !== undefined && a.kind !== "npc") return bad("调查员的 HP 上限由角色卡决定。");
    if ((patch.hp ?? a.hp) > (patch.hpMax ?? a.hpMax)) return bad("当前 HP 不能高于上限。");
    const fields = Object.keys(patch) as (keyof typeof patch)[];
    const changed = fields.filter((k) => patch[k] !== a[k]);
    if (!changed.length) return bad("没有需要调整的属性。");
    const notes: string[] = [];
    if (patch.hp !== undefined && patch.hp !== a.hp) {
      if (patch.hp < a.hp) a.wound++;
      notes.push(`HP ${a.hp} → ${patch.hp}`);
    }
    Object.assign(a, patch);
    if (changed.includes("dex")) a.initiative = a.dex + (a.readyFirearm ? 50 : 0);
    if (changed.includes("hpMax")) notes.push(`HP 上限 ${a.hpMax}`);
    if (changed.includes("condition"))
      notes.push({ normal: "正常", unconscious: "昏迷", dying: "濒死", dead: "死亡" }[a.condition]);
    if (changed.includes("major")) notes.push(a.major ? "重伤" : "解除重伤");
    const statusChanged = changed.includes("condition") || changed.includes("major");
    if (statusChanged || changed.includes("hp") || changed.includes("hpMax")) {
      s.effects.push({
        id: randomUUID(),
        kind: a.kind,
        actorId: a.id,
        ...(changed.includes("hp") && { hp: a.hp }),
        ...(changed.includes("hpMax") && { hpMax: a.hpMax }),
        ...((statusChanged || changed.includes("hp")) && {
          combatStatus: { condition: a.condition, major: a.major },
        }),
        at: new Date(),
      });
    }
    // Don't broadcast the target's private Dodge score.
    if (changed.some((k) => ["armor", "dex", "dodge", "attacks"].includes(k)))
      notes.push("调整本场战斗属性");
    if (s.mode === "auto") s.autoPaused = true;
    announce(s, `守密人裁定 ${a.name}：${notes.join("，")}。原因：${b.reason}`);
  }
  app.get("/api/v1/coc7/scenarios/:id/combat/options", async (req) => {
    const s = await room(req);
    keeper(s, req);
    const narrative = (req.query as { mode?: string }).mode === "narrative";
    const choices = [
      ...s.participants.map((p) => ({
        kind: "investigator",
        id: p.characterId,
        name: p.characterName,
      })),
      ...(await npcs.find({ scenarioId: s._id, keeperId: s.keeperId }).toArray()).map((n) => ({
        kind: "npc",
        id: n._id,
        name: n.name,
      })),
    ];
    const actors = await Promise.all(
      choices.map(async (c, i) => {
        try {
          const a = await actorFor(
            s,
            {
              ...c,
              side: "A",
              readyFirearm: false,
              attacks: 1,
              defense: "dodge",
              ammo: [],
            },
            i,
            narrative,
          );
          return { ...actorView(a, true), eligible: true };
        } catch (e) {
          return { ...c, key: `${c.kind}:${c.id}`, eligible: false, reason: (e as Error).message };
        }
      }),
    );
    return { data: { actors } };
  });
  app.get("/api/v1/coc7/scenarios/:id/combat", async (req) => {
    const r = await room(req),
      s = await combats.findOne(
        { scenarioId: r._id, status: { $in: ["active", "ended"] } },
        { sort: { createdAt: -1 } },
      );
    // A fight in another scene is not shown to players who are neither in it nor fighting there.
    if (
      s?.scene &&
      r.keeperId !== req.user.id &&
      !s.actors.some((a) => a.ownerId === req.user.id)
    ) {
      const { scenes } = await access.push.scenes.reader(r._id, {
        id: req.user.id,
        secrets: false,
        ended: false,
      });
      if (!scenes.includes(s.scene.id)) return { data: { combat: null } };
    }
    return { data: { combat: view(s, req, r.keeperId) } };
  });
  app.post("/api/v1/coc7/scenarios/:id/combat/start", async (req) => {
    const r = await room(req, true);
    keeper(r, req);
    const b = combatStartSchema.parse(req.body);
    checkMode(b.mode);
    const hash = fingerprint(b);
    const result = await lifecycle.start(r._id, b.operationId, hash, async () => {
      const { scene } = await access.push.scenes.tag(r._id, req.user, b);
      const actors = await Promise.all(
        b.members.map((m, i) => actorFor(r, m, i, b.mode === "narrative")),
      );
      if (
        new Set(actors.map((a) => a.key)).size !== actors.length ||
        new Set(actors.map((a) => a.side)).size < 2
      )
        bad("至少两个不同阵营，且参战角色不能重复。");
      const order = orderActors(actors);
      if (b.opening) {
        const attacker = actors.find((a) => a.key === b.opening!.attacker),
          target = actors.find((a) => a.key === b.opening!.target);
        if (!attacker || !target || attacker.side === target.side)
          bad("请指定不同阵营的突袭双方。");
        order.splice(0, order.length, attacker!.key);
      }
      const s: CombatState = {
        _id: b.operationId,
        scenarioId: r._id,
        keeperId: r.keeperId,
        combatId: b.operationId,
        activeActorKeys: actors.map((a) => a.key),
        version: 0,
        status: "active",
        mode: b.mode,
        round: 1,
        index: 0,
        order,
        actors,
        ...(scene ? { scene } : {}),
        ...(b.opening ? { opening: b.opening } : {}),
        effects: [],
        outbox: [],
        operations: { [b.operationId]: { hash } },
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      announce(
        s,
        `战斗开始（${modeNames[b.mode]}）${b.mode === "narrative" ? "：由 KP 推进行动、裁定结果并结束战斗" : b.opening ? "：先处理突袭，察觉结果与优势由 KP 确认" : "：按 DEX 降序，已准备火器 +50；同 DEX 比较战斗技能，再同值按 KP 列表顺序"}。`,
      );
      for (const actor of s.actors) if (eligible(actor)) speak(s, actor, "opening");
      await place(s);
      return s;
    });
    if (result.kind === "closed") return bad("调查已结束。");
    if (result.kind === "operationChanged") return bad("相同操作编号不能创建不同战斗。");
    if (result.kind !== "started") return bad("剧本或参战人物已有活动战斗，或操作编号已使用。");
    await flush(result.combat);
    return {
      data: {
        combat: view(
          await drain((await combats.findOne({ _id: result.combat._id }))!, req.user.id),
          req,
          r.keeperId,
        ),
      },
    };
  });
  app.post("/api/v1/coc7/scenarios/:id/combat/commands", async (req) => {
    const r = await room(req, true),
      b = combatCommandSchema.parse(req.body),
      hash = fingerprint({ body: b, userId: req.user.id });
    let s = await combats.findOne({
      _id: b.combatId,
      scenarioId: r._id,
      status: { $in: ["active", "ended"] },
    });
    if (!s) bad("战斗不存在。");
    await flush(s!);
    s = (await combats.findOne({ _id: s!._id }))!;
    if (s.operations[b.operationId]) {
      if (s.operations[b.operationId].hash !== hash) bad("原操作编号的请求内容发生变化。");
      return { data: { combat: view(await drain(s, req.user.id), req, r.keeperId) } };
    }
    if (s.status !== "active" || s.version !== b.version)
      bad("战斗已结束或版本改变，请刷新。", "COC_COMBAT_STALE");
    const next = withDice(structuredClone(s), req.user.id);
    await syncResources(next);
    const a = currentActor(next)!,
      isKeeper = r.keeperId === req.user.id;
    const control = (who: CombatActor) => {
      if (!isKeeper && (who.kind !== "investigator" || who.ownerId !== req.user.id))
        bad("无权操控该角色。", "COC_COMBAT_CONTROL", 403);
    };
    if (["end", "mode", "next", "adjust", "condition", "repair"].includes(b.action)) {
      keeper(r, req);
      if (b.action === "mode") {
        if (!b.mode) return bad("请选择战斗模式。");
        checkMode(b.mode);
        if (b.mode === "narrative" && next.pending) {
          // Keep committed dice, Luck, ammunition and the current turn. The KP
          // takes over the outstanding result; it must never settle a second time.
          delete next.pending;
          announce(next, "当前攻击转交 KP 口头裁定，不再自动结算伤害；已掷骰和资源消耗保留。");
        } else if (b.mode === "manual" && next.mode === "auto" && next.pending) {
          // NPC confirmations were implicit. Allow the KP to review before settlement.
          next.pending.confirmed = next.pending.confirmed.filter((key) =>
            next.actors.some((actor) => actor.key === key && actor.kind === "investigator"),
          );
        }
        next.mode = b.mode;
        next.autoPaused = false;
        announce(next, `守密人切换为${modeNames[b.mode]}。`);
      } else if (b.action === "adjust") {
        adjust(next, b);
      } else if (b.action === "repair") {
        if (!b.reason) bad("解除故障必须填写裁定原因。");
        const target = next.actors.find((a) => a.key === b.target),
          w = target?.weapons.find((w) => w.slot === (b.weapon ?? target.weapon));
        if (!target || !w?.firearm || w.manualOnly || !w.jammed)
          bad("请选择发生故障的枪械及其持有者。");
        w!.jammed = false;
        effect(next, target!);
        announce(next, `守密人因「${b.reason}」确认 ${target!.name} 的 ${w!.name} 已排除故障。`);
      } else if (b.action === "condition") {
        if (!b.reason) bad("状态裁定必须填写原因。");
        const target = next.actors.find((a) => a.key === b.target);
        if (!target || !b.condition) bad("请选择参战角色和状态。");
        target!.condition = b.condition!;
        effect(next, target!);
        announce(next, `守密人因「${b.reason}」将 ${target!.name} 的战斗状态设为 ${b.condition}。`);
      } else if (b.action === "end") {
        if (next.pending) bad("先完成当前攻击与双方确认，再结束战斗。");
        next.status = "ended";
        announce(next, "守密人结束战斗，返回调查模式。");
      } else {
        const resuming = next.autoPaused;
        next.autoPaused = false;
        if (!resuming && !next.pending) {
          advance(next);
          announce(next, b.reason ? `${a.name}：${b.reason}` : "守密人推进战斗回合。");
        }
      }
    } else if (next.mode === "narrative") {
      return bad("纯口胡模式请在聊天中描述行动，由 KP 裁定并推进。");
    } else if (b.action === "volley") {
      keeper(r, req);
      volley(next, b);
    } else if (b.action === "respond") {
      const p = next.pending;
      if (!p || p.phase !== "response" || !b.defense) bad("当前没有等待应对的攻击。");
      const defender = next.actors.find((a) => a.key === p!.target)!;
      control(defender);
      if ((b.defense === "fight_back" || b.defense === "maneuver") && b.weapon !== undefined) {
        if (!defender.weapons.some((w) => w.slot === b.weapon)) bad("请选择有效的应对武器。");
        defender.weapon = b.weapon;
      }
      respond(next, b.defense, b);
    } else if (b.action === "confirm") {
      const p = next.pending;
      if (!p || p.phase !== "luck") return bad("当前没有等待确认的战斗骰。");
      const awaitingCover = p.defense === "dive" && !p.attackRoll;
      const keys = awaitingCover ? [p.target] : [p.attacker, p.target];
      let allowed = false;
      for (const key of keys) {
        const who = next.actors.find((a) => a.key === key)!;
        if (isKeeper || (who.ownerId === req.user.id && who.kind === "investigator")) {
          allowed = true;
          if (!p.confirmed.includes(key)) p.confirmed.push(key);
        }
      }
      if (!allowed) bad("无权确认这次攻击。", "COC_COMBAT_CONTROL", 403);
      if (awaitingCover) rollAttack(next);
      if (!p.fireMode && [p.attacker, p.target].every((k) => p.confirmed.includes(k))) settle(next);
    } else {
      if (next.pending) bad("先处理当前攻击。");
      control(a);
      if (!eligible(a)) bad("该角色无法行动。");
      if (b.action === "attack" || b.action === "maneuver") attack(next, a, b);
      else if (b.action === "aim") aim(next, a, b);
      else if (b.action === "reload") reload(next, a, b.weapon, b);
      else if (b.action === "aid" || b.action === "medicine") treat(next, a, b.action, b.target);
      else {
        announce(next, `${a.name}：${b.reason || "结束本次行动"}。`);
        advance(next);
      }
    }
    s = await write(s, next, b.operationId, hash);
    return { data: { combat: view(await drain(s, req.user.id), req, r.keeperId) } };
  });
}

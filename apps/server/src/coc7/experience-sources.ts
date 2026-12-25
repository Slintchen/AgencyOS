import type { ModuleStorage } from "../sdk/index.js";
import type { Card, Scenario } from "./api.js";
import type { CombatState } from "./combat-rules.js";
import type { Opposed } from "./opposed-model.js";
import { eligibleId, experienceState, type Candidate } from "./experience-model.js";
import { fullSkills } from "./rules.js";
import { equippedWeapons, normalizedSheet } from "./sheet.js";

type Check = {
  _id: string;
  scenarioId: string;
  createdAt: Date;
  kind: string;
  senderId?: string;
  recipientId?: string;
  roll: {
    kind: string;
    characterId: string;
    key?: string;
    label: string;
    target: number;
    combatId?: string;
    attackId?: string;
    opposedId?: string;
    purpose: string;
  };
};

// Old combat messages do not name a skill slot. Only match an unambiguous,
// actually equipped weapon or one of the three named combat skills.
function combatKey(card: Card, skills: ReturnType<typeof fullSkills>, r: Check["roll"]) {
  if (
    r.purpose === "近战反击" ||
    r.purpose?.startsWith("攻击 ") ||
    r.purpose?.startsWith("战技 · ") ||
    r.purpose === "战技反制" ||
    r.purpose?.startsWith("战技反制 · ")
  ) {
    const weapons = equippedWeapons(normalizedSheet(card.profile).backpack, skills, "");
    const matches = new Set(
      weapons.filter((w) => w?.name === r.label && w.success === r.target).map((w) => w?.skillId),
    );
    if (matches.size === 1) return [...matches][0];
  } else if (["闪避", "急救", "医学"].includes(r.label)) {
    const hits = skills.filter((s) => s.name === r.label && s.value === r.target);
    if (hits.length === 1) return hits[0].id;
  }
}

/** Server records, never a client-supplied face, target, or skill name. No write on read. */
export async function experienceCandidates(
  storage: ModuleStorage,
  scenario: Scenario,
  cards: Card[],
) {
  const scenarioId = scenario._id;
  const candidates = new Map<string, Candidate[]>();
  const sheets = new Map(
    cards.map((card) => {
      candidates.set(card._id, []);
      const state = experienceState(card, scenarioId);
      return [
        card._id,
        {
          card,
          skills: fullSkills(card.profile, card.stats, card.growth),
          seen: new Set(state.sources.map((s) => s.sourceId)),
          startedAt: state.startedAt,
        },
      ];
    }),
  );
  const add = (
    cardId: string,
    key: string | undefined,
    label: string,
    sourceId: string,
    markedAt: Date,
  ) => {
    const sheet = sheets.get(cardId);
    if (
      !sheet ||
      !key ||
      !eligibleId(key) ||
      sheet.seen.has(sourceId) ||
      (sheet.startedAt && markedAt <= sheet.startedAt)
    )
      return;
    const skill = sheet.skills.find((s) => s.id === key);
    if (!skill || label !== skill.name + (skill.specialty ? `（${skill.specialty}）` : "")) return;
    sheet.seen.add(sourceId);
    candidates.get(cardId)!.push({
      skillId: key,
      specialty: skill.specialty,
      sourceId,
      kind: "roll",
      status: "candidate",
      markedAt,
    });
  };
  // A standard contest only becomes final on resolution. Hidden dice have no chat
  // message: their stable identity stays here and in the keeper-only projection.
  const final = new Set<string>();
  for await (const o of storage
    .collection<Opposed>("coc7OpposedChecks")
    .find(
      { scenarioId, status: "resolved", _luckReservation: { $exists: false } },
      { projection: { first: 1, second: 1, createdAt: 1 } },
    )) {
    for (const p of [o.first, o.second]) {
      if (
        p.type !== "investigator" ||
        p.kind !== "skill" ||
        !p.confirmed ||
        !p.passed ||
        p.luckSpent
      )
        continue;
      if (p.hidden && p.diceId)
        add(p.characterId, p.key, p.label, `hidden:${p.diceId}`, o.createdAt);
      else if (p.messageId) final.add(p.messageId);
    }
  }
  const combats = new Map<string, string | undefined>();
  for await (const battle of storage
    .collection<CombatState>("coc7Combats")
    .find({ scenarioId }, { projection: { "pending.id": 1 } }))
    combats.set(battle._id, battle.pending?.id);
  for (const privateChannel of [false, true]) {
    const messages = storage.collection<Check>(privateChannel ? "coc7Whispers" : "coc7Messages");
    const checks = messages.find(
      {
        scenarioId,
        kind: "roll",
        "roll.kind": "skill",
        "roll.characterId": { $in: [...sheets.keys()] },
        "roll.success": true,
        "roll.growthEligible": { $ne: false },
        "roll.luck": { $exists: false },
        _luckPending: { $exists: false },
        retractedAt: { $exists: false },
        ...(privateChannel
          ? { $or: [{ recipientId: scenario.keeperId }, { senderId: scenario.keeperId }] }
          : {}),
      },
      {
        projection: {
          createdAt: 1,
          "roll.characterId": 1,
          "roll.key": 1,
          "roll.label": 1,
          "roll.target": 1,
          "roll.combatId": 1,
          "roll.attackId": 1,
          "roll.opposedId": 1,
          "roll.purpose": 1,
        },
      },
    );
    for await (const m of checks) {
      const r = m.roll;
      if (r.opposedId && !final.has(m._id)) continue;
      const sheet = sheets.get(r.characterId)!;
      const id = `${privateChannel ? "whisper" : "roll"}:${m._id}`;
      if (!r.combatId) add(r.characterId, r.key, r.label, id, m.createdAt);
      else if (combats.has(r.combatId) && combats.get(r.combatId) !== r.attackId) {
        const key = combatKey(sheet.card, sheet.skills, r);
        const skill = key && sheet.skills.find((s) => s.id === key);
        if (skill)
          add(
            r.characterId,
            skill.id,
            skill.name + (skill.specialty ? `（${skill.specialty}）` : ""),
            id,
            m.createdAt,
          );
      }
    }
  }
  return candidates;
}

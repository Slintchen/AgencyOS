import test from "node:test";
import assert from "node:assert/strict";
import { investigationCards } from "../src/coc7/tactical.js";
import { coc7Module } from "../src/coc7/module.js";
import { createCoc7Push } from "../src/coc7/push.js";
import { profileSchema } from "../src/coc7/rules.js";
import { npcInput } from "../src/coc7/npc.js";
import type { Card } from "../src/coc7/api.js";
import { blankGame, type Context } from "../src/platform/tactical-model.js";
import { apply } from "../src/platform/tactical-actions.js";
import { project } from "../src/platform/tactical-view.js";

function fixture() {
  const profile = profileSchema.parse({ name: "艾达", age: 45, occupationId: "occ-2" });
  profile.backpack.items[0] = { name: "手电筒", quantity: 1, icon: "🔦" };
  const card: Card = {
    _id: "ada",
    ownerId: "a",
    ownerName: "A",
    profile,
    stats: { STR: 60, CON: 55, SIZ: 65, DEX: 60, APP: 50, INT: 70, POW: 55, EDU: 60 },
    initialLuck: 40,
    method: "random",
    provenance: "server_random",
    resources: { hp: 10, mp: 8, san: 41, luck: 35 },
    version: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const npc = {
    ...npcInput.parse({
      name: "管家",
      hp: 7,
      hpMax: 10,
      move: "5",
      notes: "keeper-only",
      sourceText: "unpublished",
    }),
    _id: "inn",
    scenarioId: "s",
    keeperId: "k",
    version: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const seats = [{ userId: "a", displayName: "A", characterId: "ada", characterName: "艾达" }];
  return { card, npc, seats };
}
test("CoC7 uses enrolled card IDs and MOV, checks ownership and handles status and free-text NPC movement", () => {
  const { card, npc, seats } = fixture();
  const cards = investigationCards(seats, [card, { ...card, _id: "other" }], [npc]);
  assert.deepEqual(
    cards.map((c) => c.id),
    ["investigator:ada", "npc:inn"],
  );
  assert.equal(cards[0].movement, 6);
  assert.equal(cards[1].movement, 5);
  assert.deepEqual(cards[0].equipment, ["手电筒"]);
  assert.equal(cards[0].bars?.[0].max, 12);
  assert.equal(investigationCards(seats, [{ ...card, ownerId: "b" }], []).length, 0);
  assert.equal(investigationCards(seats, [{ ...card, _id: "replacement" }], []).length, 0);
  assert.equal(
    investigationCards([], [], [{ ...npc, move: "步行 6 / 其他 9" }])[0].movement,
    undefined,
  );
  for (const condition of ["unconscious", "dying", "dead"]) {
    const combatStatus = { condition, major: true };
    assert(
      investigationCards(seats, [{ ...card, combatStatus }], [{ ...npc, combatStatus }]).every(
        (c) => c.down,
      ),
    );
  }
  assert(
    investigationCards(
      seats,
      [{ ...card, resources: { ...card.resources, hp: 0 } }],
      [{ ...npc, hp: 0 }],
    ).every((c) => c.down),
  );
});
test("CoC7 map hides private sheets and NPC data from other investigators, including delegated NPCs", () => {
  const { card, npc, seats } = fixture();
  const policy = coc7Module.tables.tactical!;
  const g = blankGame(policy);
  const host: Context = {
    host: true,
    user: "k",
    active: false,
    players: ["a", "b"],
    policy,
    cards: investigationCards(seats, [card], [npc]),
  };
  const a = { ...host, host: false, user: "a" },
    b = { ...a, user: "b" };
  g.settings.enabled = true;
  const layer = () => Array(25).fill(0);
  apply(
    g,
    {
      op: "publish",
      scenes: [
        {
          id: "hall",
          name: "hall",
          width: 5,
          height: 5,
          ground: layer(),
          objects: layer(),
          rugs: layer(),
          props: layer(),
          blocked: layer(),
        },
      ],
    },
    host,
  );
  for (const [i, c] of host.cards.entries())
    apply(g, { op: "deploy", scene: "hall", id: c.id, x: 1 + i, y: 1 }, host);
  assert.equal(project(g, a).scenes.length, 0);
  assert(!JSON.stringify(project(g, a)).includes("管家"));
  apply(g, { op: "manage", id: "npc:inn", controller: "b" }, host);
  a.active = b.active = true;
  assert.equal(project(g, a).scenes[0].pawns[0].bars?.length, 3);
  const other = project(g, b);
  assert.equal(other.scenes[0].pawns.length, 2);
  assert(other.scenes[0].pawns.every((p) => !p.bars?.length));
  assert(!JSON.stringify(other).includes("手电筒"));
  assert(!JSON.stringify(project(g, host)).includes("keeper-only"));
  assert.throws(() => apply(g, { op: "round" }, { ...host, ended: true }));
});
test("CoC7 tactical invalidation follows public status updates without exposing KP notes or whispers", () => {
  const notices: string[] = [];
  const push = createCoc7Push(
    { broadcast() {}, async toTable() {} },
    { invalidate: (id) => notices.push(id) },
  );
  push.changed("s", "npcs", "secrets");
  push.changed("s", "whispers", { users: ["b", "k"] });
  push.chat("s", { visibility: "keeper" });
  assert.deepEqual(notices, []);
  push.changed("s", "room");
  push.changed("s", "combat");
  push.listed("s");
  assert.deepEqual(notices, ["s", "s", "s"]);
});

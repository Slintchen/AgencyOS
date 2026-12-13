import assert from "node:assert/strict";
import test from "node:test";
import { autoCombat, npcLinePresets } from "../src/sdk/auto-combat.js";

test("NPC presets: omitted cues inherit, empty strings silence; no rules are supplied", () => {
  assert.equal(autoCombat.line("opening"), npcLinePresets[0].lines.opening);
  assert.equal(autoCombat.line("heal", { heal: "" }), "");
  assert.equal(autoCombat.line("attack", { attack: "到我了" }), "到我了");
  assert.equal("decide" in autoCombat, false);
  for (const preset of npcLinePresets) assert.equal(Object.keys(preset.lines).length, 5);
});

test("NPC driver: a non-CoC encounter stops on human input or at 40 commits; paused work is not replayed", async () => {
  type Battle = { steps: number; paused: boolean };
  const drive = (initial: Battle, waitAt: number) =>
    autoCombat.drain(initial, {
      running: (s) => !s.paused,
      prepare: async (s) => ({ ...s }),
      decide: (s) => (s.steps === waitAt ? null : "advance"),
      apply: (s) => {
        s.steps++;
      },
      async save(old, draft, kind) {
        assert.equal(draft.steps - old.steps, kind === "pause" ? 0 : 1);
        return { ...draft, paused: kind === "pause" };
      },
    });
  const start = { steps: 0, paused: false };
  assert.deepEqual(await drive(start, 3), { steps: 3, paused: false });
  const paused = await drive(start, 50);
  assert.deepEqual(paused, { steps: 40, paused: true });
  assert.equal(await drive(paused, 50), paused);
  assert.equal(start.steps, 0);
});

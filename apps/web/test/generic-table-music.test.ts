import assert from "node:assert/strict";
import test from "node:test";
import { genericMusicSeat } from "../src/platform/genericMusic";
import type { RulesModule } from "../src/platform/types";

const rules: RulesModule = {
  id: "dnd",
  name: "DND",
  state: "running",
  capabilities: [],
  sdk: null,
  version: null,
  bundled: false,
  reason: null,
  offline: false,
  sheets: null,
  entry: { api: null, web: null },
  dice: { freeRolls: false },
  tables: {
    kind: null,
    generic: true,
    chat: false,
    spectators: true,
    openHosting: { enabled: false, supported: false },
    features: {
      music: true,
      chat: false,
      board: false,
      rulebooks: false,
      autoCombat: false,
      tacticalMap: false,
    },
  },
};
const access = { viewer: true, host: true, member: false, played: false, secrets: true };
const table = { id: "room", module: "dnd", status: "active" as const, access };
const musicOnly = (cap: string) => cap === "tables.music-v1";

test("generic music: DND and other opt-in modules need neither chat nor a particular provider", () => {
  for (const module of ["dnd", "other"]) {
    const room = { ...table, module };
    const mod = { ...rules, id: module };
    assert.deepEqual(genericMusicSeat(room, mod, "gm", musicOnly), {
      userId: "gm",
      module,
      tableId: "room",
      active: true,
      host: true,
      library: false,
    });
    const player = { ...access, host: false, secrets: false, member: true };
    const seat = genericMusicSeat({ ...room, access: player }, mod, "player", () => true);
    assert.equal(seat?.host, false);
    assert.equal(seat?.library, true);
    assert.equal(
      genericMusicSeat({ ...room, status: "ended" }, mod, "gm", musicOnly)?.active,
      false,
    );
  }
});

test("generic music: no recruiting seats, spectators, previous players or anonymous users", () => {
  assert.equal(genericMusicSeat(table, rules, undefined, musicOnly), undefined);
  assert.equal(
    genericMusicSeat({ ...table, status: "recruiting" }, rules, "gm", musicOnly),
    undefined,
  );
  for (const denied of [
    { ...access, viewer: false },
    { ...access, host: false },
    { ...access, host: false, played: true },
  ]) {
    assert.equal(genericMusicSeat({ ...table, access: denied }, rules, "gm", musicOnly), undefined);
  }
});

test("generic music: require this running generic module, resolved switch and platform support", () => {
  const { tables } = rules;
  const modules: (RulesModule | undefined)[] = [
    undefined,
    { ...rules, id: "different" },
    { ...rules, state: "failed" },
    { ...rules, tables: { ...tables, generic: false } },
    { ...rules, tables: { ...tables, features: undefined } },
    { ...rules, tables: { ...tables, features: { ...tables.features!, music: false } } },
  ];
  for (const mod of modules) assert.equal(genericMusicSeat(table, mod, "gm", musicOnly), undefined);
  assert.equal(
    genericMusicSeat(table, rules, "gm", (cap) => !musicOnly(cap)),
    undefined,
  );
});
